'use strict';
// Delivers transactional outbox rows. With EVENT_WEBHOOK_URL empty, events stay unpublished in the table.
const { tx } = require('../database/db');
const { poller } = require('../shared/poller');

async function deliver() {
  const url = process.env.EVENT_WEBHOOK_URL;
  if (!url) return;
  await tx(async (db) => {
    const { rows } = await db.query('SELECT * FROM outbox_events WHERE published_at IS NULL ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED');
    for (const e of rows) {
      const response = await fetch(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.EVENT_WEBHOOK_TOKEN}` },
        body: JSON.stringify({
          event_id: e.id, event_type: e.event_type, schema_version: 1, tenant_id: e.tenant_id, organization_id: e.organization_id,
          aggregate_id: e.aggregate_id, occurred_at: e.created_at, request_id: e.request_id, payload: e.payload,
        }),
      });
      if (!response.ok) throw new Error(`event delivery returned ${response.status}`);
      await db.query('UPDATE outbox_events SET published_at=now() WHERE id=$1', [e.id]);
    }
  });
}
module.exports = { start: () => poller(deliver, 2000) };
