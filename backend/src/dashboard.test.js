// Dashboard command centre accuracy, occupancy formula, alerts, RBAC visibility & shift reconciliation tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.JWT_SECRET = 'dashboard-test-secret-0123456789abcdef';
process.env.SEED_ADMIN_PASSWORD = 'DashTestPassword!99';
process.env.OPEN_ACCESS = 'false';
process.env.NO_LOGIN = 'false';

const { createApp, openDatabase } = require('./server');

let base, db, server, tmpDir, adminTok, secTok, dailyCatId, compCatId;

async function api(method, p, body, tok) {
  const headers = { 'content-type': 'application/json' };
  if (tok) headers.authorization = 'Bearer ' + tok;
  const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-dash-'));
  const dbPath = path.join(tmpDir, 'dash.db');
  db = await openDatabase(dbPath);
  server = createApp(db, { dbPath, backupDir: path.join(tmpDir, 'backups') }).listen(0);
  await new Promise(r => server.on('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  adminTok = (await api('POST', '/api/auth/login', { username: 'admin', password: 'DashTestPassword!99' })).json.token;
  const roles = (await api('GET', '/api/roles', null, adminTok)).json.data;
  const secRole = roles.find(r => r.name === 'Security');
  await api('POST', '/api/users', { full_name: 'Sec Dash', username: 'sec_dash', password: 'Password!1', role_id: secRole.id }, adminTok);
  secTok = (await api('POST', '/api/auth/login', { username: 'sec_dash', password: 'Password!1' })).json.token;
  const cats = (await api('GET', '/api/categories', null, adminTok)).json.data;
  dailyCatId = cats.find(c => c.code === 'daily').id;
  compCatId = cats.find(c => c.code === 'vip').id;
});

test.after(async () => {
  server.close();
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('occupancy excludes out_of_service bays from usable capacity', async () => {
  // Default seed: 150 total, 2 out_of_service => 148 usable
  const spaces = await api('GET', '/api/spaces', null, adminTok);
  assert.equal(spaces.json.occupancy.total, 150);
  assert.equal(spaces.json.occupancy.out_of_service, 2);
  assert.equal(spaces.json.occupancy.usable_capacity, 148);
  assert.equal(spaces.json.occupancy.occupancy_pct, 0);

  // Enter 1 vehicle -> 1 / 148 * 100 = 0.7%
  const e = await api('POST', '/api/sessions/entry', { registration: 'KCA001A', category_id: dailyCatId }, adminTok);
  assert.equal(e.status, 201);
  const d = await api('GET', '/api/dashboard', null, adminTok);
  assert.equal(d.json.occupancy.occupied, 1);
  assert.equal(d.json.occupancy.occupancy_pct, Math.round((1 / 148) * 1000) / 10);
});

test('revenue excludes complimentary, tracks cash/mpesa/card & alerts, RBAC hides finance from Security', async () => {
  // Open shift & collect payment on KCA001A (exit it)
  await api('POST', '/api/shifts/open', { station: 'Main Gate', opening_cash: 1000 }, adminTok);
  const active = await api('GET', '/api/sessions/active', null, adminTok);
  const sessId = active.json.data[0].id;
  const ex = await api('POST', `/api/sessions/${sessId}/exit`, { payments: [{ method: 'cash', amount: 400 }] }, adminTok);
  assert.equal(ex.status, 200);

  // Add a complimentary vehicle (must NOT increase revenue!)
  const compEntry = await api('POST', '/api/sessions/entry', {
    registration: 'KCB002B', category_id: compCatId,
    comp: { comp_category: 'vip', authorized_by: 'GM', reason: 'VIP guest' }
  }, adminTok);
  assert.equal(compEntry.status, 201);

  // Add a long-stay unpaid vehicle (>24h ago)
  const lsEntry = await api('POST', '/api/sessions/entry', {
    registration: 'KCC003C', category_id: dailyCatId,
    entry_time: new Date(Date.now() - 30 * 3600 * 1000).toISOString(), override: true
  }, adminTok);
  assert.equal(lsEntry.status, 201);

  // Admin dashboard sees full accurate revenue + alerts
  const d = await api('GET', '/api/dashboard', null, adminTok);
  assert.equal(d.status, 200);
  assert.equal(d.json.financial_restricted, false);
  assert.equal(d.json.revenue.today, 400);
  assert.equal(d.json.revenue.cash, 400);
  assert.equal(d.json.revenue.complimentary_today, 1);
  assert.equal(d.json.long_stay_count, 1);
  assert.equal(d.json.active_attendants, 1);
  assert.ok(d.json.alerts.some(a => a.id === 'long-stay'));
  assert.ok(d.json.alerts.some(a => a.id === 'unpaid'));
  const lib = require('./lib');
  assert.equal(d.json.timezone, 'Africa/Nairobi');
  assert.equal(d.json.business_date, lib.todayStr());
  assert.equal(d.json.revenue_series_daily30.length, 30);
  assert.ok(d.json.paid_vs_comp && typeof d.json.paid_vs_comp.paid === 'number');
  assert.ok(d.json.traffic_series.length === 7 && 'entries' in d.json.traffic_series[0] && 'exits' in d.json.traffic_series[0]);
  assert.ok(d.json.approvals && typeof d.json.approvals.pending_discounts === 'number');
  assert.ok(typeof d.json.monthly.new_this_month === 'number');

  // Africa/Nairobi midnight boundary (22:30 UTC == 01:30 EAT next day)
  assert.equal(lib.todayStr('2026-12-20T22:30:00Z'), '2026-12-21');
  assert.equal(lib.todayStr('2026-12-20T20:59:59Z'), '2026-12-20');

  // Date-filtered dashboard works
  const dPrev = await api('GET', '/api/dashboard?date=2025-01-01', null, adminTok);
  assert.equal(dPrev.status, 200);
  assert.equal(dPrev.json.business_date, '2025-01-01');
  assert.equal(dPrev.json.entered_today, 0);

  // Accountant & strictly read-only Auditor roles exist
  const rolesRes = await api('GET', '/api/roles', null, adminTok);
  const auditorRole = rolesRes.json.data.find(r => r.name === 'Auditor');
  const accountantRole = rolesRes.json.data.find(r => r.name === 'Accountant');
  assert.ok(auditorRole && accountantRole, 'Accountant and Auditor roles must exist');
  const audUser = await api('POST', '/api/users', {
    full_name: 'External Auditor', username: 'auditor_test', password: 'StrongPassword123!', role_id: auditorRole.id
  }, adminTok);
  assert.equal(audUser.status, 201);
  const audLogin = await api('POST', '/api/auth/login', { username: 'auditor_test', password: 'StrongPassword123!' });
  assert.equal(audLogin.status, 200);
  const audTok = audLogin.json.token;
  assert.equal((await api('GET', '/api/reports/revenue', null, audTok)).status, 200);
  assert.equal((await api('GET', '/api/audit', null, audTok)).status, 200);
  assert.equal((await api('POST', '/api/sessions/entry', { registration: 'KZZ999Z', category_id: dailyCatId }, audTok)).status, 403);
  assert.equal((await api('PUT', '/api/settings', { daily_rate: 999 }, audTok)).status, 403);

  // Shift current shows entries, exits, and expected drawer cash (1000 + 400 = 1400)
  const curShift = await api('GET', '/api/shifts/current', null, adminTok);
  assert.equal(curShift.json.data.exits_count, 1);
  assert.equal(curShift.json.data.expected_drawer_cash, 1400);

  // Live vehicle activity endpoint supports search & status filter
  const act = await api('GET', '/api/dashboard/activity?q=KCC003C&status=active', null, adminTok);
  assert.equal(act.status, 200);
  assert.equal(act.json.data.length, 1);
  assert.equal(act.json.data[0].registration, 'KCC003C');
  assert.equal(act.json.data[0].expected_fee, 800);

  // Security role must NOT receive restricted financial aggregates
  const secDash = await api('GET', '/api/dashboard', null, secTok);
  assert.equal(secDash.status, 200);
  assert.equal(secDash.json.financial_restricted, true);
  assert.equal(secDash.json.revenue, null);
  assert.equal(secDash.json.revenue_today, null);

  // New reports work cleanly
  const outRep = await api('GET', '/api/reports/outstanding', null, adminTok);
  assert.equal(outRep.status, 200);
  assert.equal(outRep.json.total_due, 800);
  const attRep = await api('GET', '/api/reports/attendant-performance', null, adminTok);
  assert.equal(attRep.status, 200);
  assert.ok(Array.isArray(attRep.json.rows));
});
