#!/usr/bin/env node
// CLI: Create a consistent online SQLite backup and verify integrity.
// Usage: node backend/scripts/backup-db.js
process.env.TZ = process.env.TZ || 'Africa/Nairobi';
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const path = require('path');
const { openDatabase } = require('../src/db');
const { createOnlineBackup } = require('../src/backup');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'parking.db');

(async () => {
  const db = await openDatabase(dbPath);
  try {
    const result = await createOnlineBackup(db, { dbPath, triggerType: 'manual' });
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'ok') process.exit(1);
  } finally {
    db.close();
  }
})().catch((err) => {
  console.error('Backup failed:', err.message);
  process.exit(1);
});
