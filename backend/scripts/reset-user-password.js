#!/usr/bin/env node
// Secure administrator recovery — reset a user's password from a trusted
// shell (Render Shell / SSH / local terminal).
//
//   node scripts/reset-user-password.js <username>
//
// Security properties:
//   - Requires shell access to the service host (already full control);
//     does NOT bypass authentication and exposes no credentials.
//   - Refuses to run against a missing database file (never creates or
//     initialises a database).
//   - The new password is read from a hidden prompt (never argv, never
//     logged), must be >= 12 characters, and is confirmed twice.
//   - Stored as a bcrypt hash; the user must change it on next login
//     (must_change_password = 1).
//   - Writes an audit_logs entry (action = password_reset_recovery).
//
// The password value is never printed, written to disk, or committed.

const path = require('path');
const Database = require('better-sqlite3');
const { hashPassword } = require('../src/auth');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'parking.db');
const username = String(process.argv[2] || '').trim();
if (!username) {
  console.error('Usage: node scripts/reset-user-password.js <username>');
  process.exit(2);
}

// fileMustExist: never create/initialise a database from this script.
let db;
try {
  db = new Database(dbPath, { fileMustExist: true });
} catch {
  console.error(`Database file not found: ${dbPath}`);
  console.error('Set DB_PATH to the existing production database. This script will not create one.');
  process.exit(1);
}

const user = db.prepare(`
  SELECT u.id, u.username, u.full_name, r.name AS role_name
  FROM users u JOIN roles r ON r.id = u.role_id
  WHERE lower(u.username) = lower(?) AND u.deleted_at IS NULL
`).get(username);

if (!user) {
  console.error(`No active user '${username}' found in ${dbPath}`);
  process.exit(1);
}

// Piped mode may deliver several lines in ONE chunk, and EOF must not end the
// process while a prompt is still pending — so lines are taken from a buffer
// that survives across prompts, and a missing line is a hard error.
let pipedBuffer = '';
function promptHidden(question) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    if (!stdin.isTTY) {
      stdin.setEncoding('utf8');
      const takeLine = () => {
        const m = pipedBuffer.match(/\r?\n/);
        if (!m) return null;
        const line = pipedBuffer.slice(0, m.index);
        pipedBuffer = pipedBuffer.slice(m.index + m[0].length);
        return line;
      };
      const onEnd = () => {
        stdin.off('data', onData);
        reject(new Error('Input closed before a password was provided. Nothing changed.'));
      };
      const onData = (d) => {
        pipedBuffer += d;
        const line = takeLine();
        if (line !== null) {
          stdin.off('data', onData);
          stdin.off('end', onEnd);
          resolve(line);
        }
      };
      const first = takeLine();
      if (first !== null) { resolve(first); return; }
      stdin.on('data', onData);
      stdin.once('end', onEnd);
      return;
    }
    stdin.setRawMode(true);
    stdin.resume();
    let buf = '';
    const cleanup = () => { stdin.off('data', onData); stdin.setRawMode(false); stdin.pause(); };
    const onData = (d) => {
      for (const ch of d) {
        if (ch === '\r' || ch === '\n') { cleanup(); process.stdout.write('\n'); resolve(buf); return; }
        if (ch === '\u0003') { cleanup(); process.stdout.write('\n'); reject(new Error('Cancelled')); return; }
        if (ch === '\u007f' || ch === '\b') { buf = buf.slice(0, -1); continue; }
        buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

(async () => {
  console.log(`Resetting password for ${user.full_name} <${user.username}> (${user.role_name})`);
  const p1 = await promptHidden('New password (hidden): ');
  const p2 = await promptHidden('Confirm new password (hidden): ');
  if (p1 !== p2) { console.error('Passwords do not match. Nothing changed.'); process.exit(1); }
  if (String(p1).length < 12) { console.error('Password must be at least 12 characters. Nothing changed.'); process.exit(1); }

  const hash = await hashPassword(String(p1));
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, token_version = COALESCE(token_version, 1) + 1, updated_at = ? WHERE id = ?')
      .run(hash, now, user.id);
    db.prepare(`INSERT INTO audit_logs (user_id, username, role, action, module, record_id, new_value, created_at)
      VALUES (?,?,?,?,?,?,?,?)`)
      .run(user.id, user.username, user.role_name, 'password_reset_recovery', 'users', String(user.id),
        'Password reset via shell recovery; change required at next login', now);
  });
  tx();
  db.close();
  console.log(`Done. Password updated for '${user.username}'. The user must change it at next login.`);
  console.log('No password value was printed, logged, or stored outside the bcrypt hash.');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
