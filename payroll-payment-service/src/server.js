'use strict';
const env = require('./config/env').load;
const db = require('./database/db');

async function start() {
  const config = env();
  db.connect(process.env.DATABASE_URL);
  await db.migrate();
  const { app, worker } = require('./app')(config);
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(config.port, process.env.HOST || '127.0.0.1', (e) => (e ? reject(e) : resolve(s)));
  });
  const stops = [require('./events/outbox').start(), ...(worker ? [worker()] : [])];
  console.log(`Service listening on http://127.0.0.1:${config.port}`);
  return {
    async stop() {
      await Promise.all(stops.map((stop) => stop()));
      await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
      await db.close();
    },
  };
}
module.exports = { start };

if (require.main === module) {
  start().catch((e) => { console.error(e.message); process.exit(1); });
}
