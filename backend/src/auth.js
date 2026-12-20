// Authentication, RBAC permission matrix (single source of truth).
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const JWT_EXPIRES = '8h';
const JWT_EXPIRES_MS = 8 * 60 * 60 * 1000;
const SESSION_COOKIE = 'ma_session';
const CSRF_COOKIE = 'ma_csrf';
// Pre-computed bcrypt hash for constant-time login failure when username does not exist.
const DUMMY_BCRYPT_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

const PERMISSIONS = [
  ['dashboard.view', 'View dashboard'],
  ['sessions.view', 'View parking sessions / verify tickets'],
  ['sessions.entry', 'Register vehicle entry'],
  ['sessions.exit', 'Process vehicle exit'],
  ['sessions.move', 'Move vehicle between spaces'],
  ['sessions.void', 'Void an active session'],
  ['sessions.override', 'Override duplicate session / backdate entry'],
  ['spaces.view', 'View parking spaces / occupancy'],
  ['spaces.manage', 'Manage spaces (status, type)'],
  ['payments.view', 'View payments'],
  ['payments.collect', 'Collect payments'],
  ['payments.refund.request', 'Request a refund'],
  ['payments.refund.approve', 'Approve / process refunds'],
  ['mpesa.view', 'View M-Pesa transactions'],
  ['mpesa.manage', 'Initiate M-Pesa STK push'],
  ['discounts.apply', 'Apply / request a discount'],
  ['discounts.approve', 'Approve discounts'],
  ['complimentary.view', 'View complimentary records'],
  ['complimentary.authorize', 'Authorize complimentary parking'],
  ['monthly.view', 'View monthly parking'],
  ['monthly.manage', 'Manage monthly packages & subscriptions'],
  ['customers.view', 'View customers'],
  ['customers.manage', 'Manage customers'],
  ['shifts.view', 'View shifts'],
  ['shifts.open', 'Open a shift'],
  ['shifts.close', 'Close own shift'],
  ['shifts.review', 'Review shifts'],
  ['recon.view', 'View reconciliation'],
  ['recon.edit', 'Prepare / edit reconciliation draft'],
  ['recon.review.supervisor', 'Supervisor reconciliation review'],
  ['recon.review.controller', 'Controller reconciliation review'],
  ['recon.finalize', 'Finalize reconciliation (manager)'],
  ['reports.view', 'View operational reports'],
  ['reports.financial', 'View financial reports'],
  ['reports.export', 'Export / print reports'],
  ['users.view', 'View users'],
  ['users.manage', 'Manage users & roles'],
  ['settings.view', 'View hotel settings'],
  ['settings.manage', 'Manage hotel settings'],
  ['promotions.manage', 'Manage promotions'],
  ['audit.view', 'View audit logs'],
  ['notifications.view', 'View notifications'],
  ['billing.view', 'View invoices & billing'],
  ['billing.manage', 'Create / edit / void invoices'],
  ['settlement.view', 'View settlement summaries'],
  ['access.view', 'Use access control / view access log'],
  ['validations.view', 'View hotel validation codes'],
  ['validations.manage', 'Issue / revoke validation codes']
];

const ALL = PERMISSIONS.map(p => p[0]);

// Role -> permission codes ('*' = everything)
const ROLE_PERMS = {
  'Administrator': ['*'],
  'Manager': ['dashboard.view', 'sessions.view', 'spaces.view', 'payments.view',
    'payments.refund.approve', 'discounts.approve', 'complimentary.view', 'complimentary.authorize',
    'monthly.view', 'customers.view', 'shifts.view', 'shifts.review',
    'recon.view', 'recon.finalize', 'reports.view', 'reports.financial', 'reports.export',
    'users.view', 'settings.view', 'audit.view', 'notifications.view',
    'billing.view',
    'billing.manage', 'settlement.view', 'access.view',
    'validations.view', 'validations.manage'],
  'Controller': ['dashboard.view', 'sessions.view', 'spaces.view', 'payments.view',
    'mpesa.view', 'discounts.approve', 'payments.refund.approve', 'complimentary.view',
    'monthly.view', 'customers.view', 'shifts.view', 'shifts.review',
    'recon.view', 'recon.edit', 'recon.review.controller',
    'reports.view', 'reports.financial', 'reports.export',
    'settings.view', 'audit.view', 'notifications.view',
    'billing.view',
    'settlement.view', 'access.view',
    'validations.view', 'validations.manage'],
  'Supervisor': ['dashboard.view', 'sessions.view', 'sessions.entry', 'sessions.move',
    'sessions.void', 'sessions.override', 'spaces.view',
    'complimentary.view', 'complimentary.authorize', 'discounts.apply',
    'monthly.view', 'customers.view', 'customers.manage',
    'shifts.view', 'shifts.review', 'recon.view', 'recon.review.supervisor',
    'reports.view', 'reports.export', 'settings.view', 'notifications.view',
    'billing.view',
    'access.view',
    'validations.view', 'validations.manage'],
  'Cashier': ['dashboard.view', 'sessions.view', 'sessions.exit', 'spaces.view',
    'payments.view', 'payments.collect', 'payments.refund.request', 'discounts.apply',
    'monthly.view', 'customers.view', 'shifts.view', 'shifts.open', 'shifts.close',
    'reports.view', 'settings.view', 'notifications.view', 'mpesa.view',
    'billing.view',
    'access.view',
    'validations.view'],
  'Parking Attendant': ['dashboard.view', 'sessions.view', 'sessions.entry', 'sessions.exit',
    'sessions.move', 'spaces.view', 'payments.view', 'payments.collect', 'discounts.apply',
    'monthly.view', 'customers.view', 'shifts.view', 'shifts.open', 'shifts.close',
    'reports.view', 'settings.view', 'notifications.view', 'mpesa.view',
    'access.view'],
  'Security': ['dashboard.view', 'sessions.view', 'spaces.view', 'complimentary.view',
    'settings.view', 'notifications.view',
    'access.view'],
  'Accounts': ['dashboard.view', 'sessions.view', 'spaces.view', 'payments.view',
    'mpesa.view', 'monthly.view', 'customers.view', 'shifts.view',
    'recon.view', 'reports.view', 'reports.financial', 'reports.export',
    'settings.view', 'audit.view', 'notifications.view',
    'billing.view',
    'billing.manage', 'settlement.view', 'access.view',
    'validations.view', 'validations.manage'],
  'Accountant': ['dashboard.view', 'sessions.view', 'spaces.view', 'payments.view',
    'mpesa.view', 'complimentary.view', 'monthly.view', 'customers.view', 'shifts.view',
    'recon.view', 'recon.edit', 'reports.view', 'reports.financial', 'reports.export',
    'settings.view', 'audit.view', 'notifications.view',
    'billing.view', 'billing.manage', 'settlement.view', 'access.view',
    'validations.view'],
  'Auditor': ['dashboard.view', 'sessions.view', 'spaces.view', 'payments.view',
    'mpesa.view', 'complimentary.view', 'monthly.view', 'customers.view', 'shifts.view',
    'recon.view', 'reports.view', 'reports.financial', 'reports.export',
    'settings.view', 'audit.view', 'notifications.view',
    'billing.view', 'settlement.view', 'access.view', 'validations.view']
};

function roleHasPermission(roleName, code) {
  const perms = ROLE_PERMS[roleName] || [];
  return perms.includes('*') || perms.includes(code);
}

function expandPermissions(roleName) {
  const perms = ROLE_PERMS[roleName] || [];
  return perms.includes('*') ? ALL.slice() : perms.slice();
}

// JWT secret policy (see DEPLOY-RENDER.md):
// - the secret comes ONLY from the JWT_SECRET environment variable;
// - production refuses to start without a strong secret, and never signs or
//   verifies with the development fallback (no silent generation, no rotation);
// - the signing algorithm (HS256, default of jsonwebtoken) is unchanged.
const DEV_FALLBACK_SECRET = 'dev-secret-CHANGE-ME';
const EXAMPLE_SECRET_PLACEHOLDER = 'replace-with-a-long-random-secret';
const JWT_SECRET_ERROR = 'Set JWT_SECRET to a long random secret of at least 32 characters in production.';

function isAcceptableProductionSecret(secret) {
  return typeof secret === 'string'
    && secret.length >= 32
    && secret !== DEV_FALLBACK_SECRET
    && secret !== EXAMPLE_SECRET_PLACEHOLDER;
}

// Problems are reported by variable NAME only — never by value.
function productionEnvProblems() {
  const problems = [];
  if (!isAcceptableProductionSecret(process.env.JWT_SECRET)) problems.push(JWT_SECRET_ERROR);
  if (process.env.OPEN_ACCESS === 'true' || process.env.NO_LOGIN === 'true') {
    problems.push('OPEN_ACCESS and NO_LOGIN must be disabled in production.');
  }
  return problems;
}

// One-pass validation of every required production flag so a single restart
// reports ALL misconfigurations instead of one per deploy.
function validateProductionEnv() {
  if (process.env.RENDER && process.env.NODE_ENV !== 'production') {
    throw new Error('NODE_ENV must be set to "production" on Render — without it the JWT_SECRET and access guards are silently disabled.');
  }
  if (process.env.NODE_ENV !== 'production') return;
  const problems = productionEnvProblems();
  if (problems.length) {
    throw new Error(
      'Production configuration invalid (fix these environment variables; never hard-code them):\n- '
      + problems.join('\n- ')
    );
  }
}

function secretForTokens() {
  if (process.env.NODE_ENV === 'production' && !isAcceptableProductionSecret(process.env.JWT_SECRET)) {
    throw new Error(JWT_SECRET_ERROR);
  }
  return process.env.JWT_SECRET || DEV_FALLBACK_SECRET;
}

function signToken(user) {
  const secret = secretForTokens();
  const jti = crypto.randomUUID();
  const ver = Number(user.token_version || 1);
  return jwt.sign(
    { sub: user.id, username: user.username, role: user.role_name, jti, ver },
    secret,
    { expiresIn: JWT_EXPIRES, algorithm: 'HS256' }
  );
}

function verifyToken(token) {
  return jwt.verify(token, secretForTokens(), { algorithms: ['HS256'] });
}

function generateCsrfToken() {
  return crypto.randomBytes(24).toString('hex');
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

function shouldUseSecureCookie(req) {
  if (process.env.COOKIE_SECURE === 'false') return false;
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (req && req.secure) return true;
  const proto = req && req.headers ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() : '';
  if (proto === 'https') return true;
  return process.env.NODE_ENV === 'production';
}

function setAuthCookies(req, res, token) {
  const secure = shouldUseSecureCookie(req);
  const csrf = generateCsrfToken();
  const maxAge = Math.floor(JWT_EXPIRES_MS / 1000);
  const common = `Path=/; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  res.append('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; ${common}`);
  res.append('Set-Cookie', `${CSRF_COOKIE}=${encodeURIComponent(csrf)}; ${common}`);
  return csrf;
}

function clearAuthCookies(req, res) {
  const secure = shouldUseSecureCookie(req);
  const common = `Path=/; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
  res.append('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; ${common}`);
  res.append('Set-Cookie', `${CSRF_COOKIE}=; ${common}`);
}

async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

async function checkPassword(plain, hash) {
  return bcrypt.compare(plain, hash || '');
}

module.exports = {
  PERMISSIONS, ROLE_PERMS, ALL,
  JWT_EXPIRES_MS, SESSION_COOKIE, CSRF_COOKIE, DUMMY_BCRYPT_HASH,
  roleHasPermission, expandPermissions,
  signToken, verifyToken, hashPassword, checkPassword,
  generateCsrfToken, timingSafeEqualStr, parseCookies, setAuthCookies, clearAuthCookies,
  isAcceptableProductionSecret, productionEnvProblems, validateProductionEnv
};
