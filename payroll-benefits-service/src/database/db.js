'use strict';
const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

types.setTypeParser(1082, (v) => v); // DATE stays 'YYYY-MM-DD'; BIGINT and NUMERIC are already strings

let pool;
function connect(url) {
  pool = new Pool({ connectionString: url, max: 10 });
  pool.on('error', (e) => console.error('pg pool error', e.message));
  return pool;
}

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function migrate() {
  const dir = path.join(__dirname, '../../migrations');
  await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(727272)');
    await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)');
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const done = await db.query('SELECT 1 FROM schema_migrations WHERE name=$1', [name]);
      if (done.rowCount) continue;
      await db.query(fs.readFileSync(path.join(dir, name), 'utf8'));
      await db.query('INSERT INTO schema_migrations VALUES ($1)', [name]);
    }
  });
}

module.exports = { connect, tx, migrate, close: () => pool && pool.end() };
