#!/usr/bin/env node
// CLI: Safely test restoring a backup file into an isolated temp database.
// NEVER touches the active production database.
// Usage: node backend/scripts/restore-test.js <path-to-backup.db>
const path = require('path');
const { testRestoreInTemp } = require('../src/backup');

const target = process.argv[2];
if (!target) {
  console.error('Usage: node backend/scripts/restore-test.js <path-to-backup.db>');
  process.exit(1);
}

try {
  const result = testRestoreInTemp(path.resolve(target));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
} catch (err) {
  console.error('Restore test failed:', err.message);
  process.exit(1);
}
