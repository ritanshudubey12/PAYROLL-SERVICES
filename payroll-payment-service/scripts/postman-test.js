'use strict';
// Runs the whole Postman collection (via Newman) against a fresh throwaway database.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
require('../src/config/env');
const newman = require('newman');
const { startDatabase } = require('./database');

(async () => {
  const url = new URL(process.env.DATABASE_URL);
  url.port = String(Number(url.port) + 100);
  process.env.DATABASE_URL = url.toString();
  // Own ports, so the test also runs while the service is up (npm run dev or Docker)
  process.env.PORT = String(Number(process.env.PORT) + 100);
  const environment = require('../postman/local.postman_environment.json');
  environment.values.find((v) => v.key === 'base_url').value = `http://127.0.0.1:${process.env.PORT}`;
  const dataDir = path.join(root, '.pgdata-test');
  fs.rmSync(dataDir, { recursive: true, force: true });
  const stopDb = await startDatabase(url.toString(), dataDir);
  const { start } = require('../src/server');
  const running = await start();
  const summary = await new Promise((resolve, reject) => newman.run({
    collection: require('../postman/collection.json'),
    environment,
    reporters: ['cli'], delayRequest: 50,
  }, (error, result) => (error ? reject(error) : resolve(result))));
  await running.stop();
  await stopDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
  const { stats, failures } = summary.run;
  console.log(`\nRequests ${stats.requests.total}, assertions ${stats.assertions.total}, failures ${failures.length}`);
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
