'use strict';
// Starts the local database and the service together. Ctrl+C stops both.
const path = require('path');
require('../src/config/env');
const { startDatabase } = require('./database');
const { start } = require('../src/server');

(async () => {
  const stopDb = await startDatabase(process.env.DATABASE_URL, path.join(__dirname, '../.pgdata'));
  const running = await start();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => { await running.stop(); await stopDb(); process.exit(0); });
  }
})().catch((e) => { console.error(e); process.exit(1); });
