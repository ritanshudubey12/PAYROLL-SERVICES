'use strict';
// Local PostgreSQL without installing anything. Skipped when DATABASE_URL already answers.
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function reachable(url) {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 2000 });
  try { await client.connect(); await client.end(); return true; } catch { return false; }
}

async function startDatabase(url, dataDir) {
  if (await reachable(url)) return async () => {};
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const u = new URL(url);
  const name = u.pathname.slice(1);
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir, port: Number(u.port), user: u.username, password: u.password, persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {},
  });
  const fresh = !fs.existsSync(path.join(dataDir, 'PG_VERSION'));
  if (fresh) await pg.initialise();
  await pg.start();
  const admin = pg.getPgClient();
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [name]);
  if (!exists.rowCount) await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  return () => pg.stop();
}
module.exports = { startDatabase };
