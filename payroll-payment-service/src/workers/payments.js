'use strict';
const { tx } = require('../database/db');
const s = require('../shared/store');
const bank = require('../integrations/sandbox-bank');
const { setStatus, settle, deriveBatch } = require('../shared/ledger');
const { poller } = require('../shared/poller');

const systemContext = (row) => ({ tenant_id: row.tenant_id, organization_id: row.organization_id, user_id: row.created_by, request_id: 'worker' });

// Claim first and commit, so the attempt and its idempotency key exist before the provider is called.
async function claim() {
  return tx(async (db) => {
    const { rows } = await db.query("SELECT * FROM payment_instructions WHERE status='QUEUED' ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED");
    const claimed = [];
    for (const row of rows) {
      const ctx = systemContext(row);
      const attemptNo = (await s.find(db, ctx, 'payment_attempts', { instruction_id: row.id })).length + 1;
      const attempt = await s.insert(db, ctx, 'payment_attempts', { instruction_id: row.id, attempt_no: attemptNo, idempotency_key: `${row.id}-${attemptNo}`, status: 'SUBMITTED' });
      await setStatus(db, ctx, row, 'SUBMITTED', 'sent to provider');
      claimed.push({ ctx, instruction: row, attempt });
    }
    return claimed;
  });
}

async function run() {
  // Poll what was submitted earlier, before submitting new work.
  await tx(async (db) => {
    const { rows } = await db.query("SELECT * FROM payment_instructions WHERE status='PENDING' AND updated_at < now() - interval '400 milliseconds' ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED");
    for (const row of rows) {
      const outcome = bank.status({ amount: row.amount });
      if (outcome !== 'PENDING') await settle(db, systemContext(row), row, outcome, 'status poll');
    }
  });
  for (const { ctx, instruction, attempt } of await claim()) {
    const result = bank.submit({ attemptNo: attempt.attempt_no, amount: instruction.amount, idempotencyKey: attempt.idempotency_key });
    await tx(async (db) => {
      await s.update(db, ctx, 'payment_attempts', attempt.id, { provider_reference: result.reference, status: result.status, failure_reason: result.reason });
      const current = await s.get(db, ctx, 'payment_instructions', instruction.id, { lock: true });
      if (result.status === 'FAILED') await settle(db, ctx, current, 'FAILED', result.reason);
      else {
        await setStatus(db, ctx, current, 'PENDING', 'accepted by provider');
        await deriveBatch(db, ctx, current.batch_id);
      }
    });
  }
}
// ponytail: a crash between claim and result leaves SUBMITTED rows for manual review; add provider lookup with a real adapter.
module.exports = () => poller(run, 250);
