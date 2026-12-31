'use strict';
// Runs `job` repeatedly without overlapping runs. Returns an async stop function.
function poller(job, intervalMs) {
  let stopped = false;
  let timer;
  let running = Promise.resolve();
  const tick = () => {
    running = job()
      .catch((e) => console.error('worker error:', e.message))
      .then(() => { if (!stopped) timer = setTimeout(tick, intervalMs); });
  };
  timer = setTimeout(tick, intervalMs);
  return async () => { stopped = true; clearTimeout(timer); await running; };
}
module.exports = { poller };
