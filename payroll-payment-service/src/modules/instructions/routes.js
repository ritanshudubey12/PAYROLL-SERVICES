'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { fail } = require('../../shared/errors');
const { setStatus, deriveBatch } = require('../../shared/ledger');

const r = createRouter();

r.get('/instructions/:id', { permission: 'payments.read' }, async ({ db, ctx, params }) => {
  const instruction = await s.get(db, ctx, 'payment_instructions', params.id);
  const beneficiary = await s.get(db, ctx, 'beneficiary_snapshots', instruction.beneficiary_id);
  const history = await s.find(db, ctx, 'payment_status_history', { instruction_id: instruction.id });
  return { ...instruction, masked_account: beneficiary.masked_account, history };
});

r.get('/instructions/:id/attempts', { permission: 'payments.attempts.read' }, async ({ db, ctx, params }) => {
  const instruction = await s.get(db, ctx, 'payment_instructions', params.id);
  return { items: await s.find(db, ctx, 'payment_attempts', { instruction_id: instruction.id }) };
});

// Only a confirmed FAILED payment may be retried; pending or unknown outcomes never.
r.post('/instructions/:id/retry', { permission: 'payments.batch.execute', status: 202, idempotent: true }, async ({ db, ctx, params }) => {
  const instruction = await s.get(db, ctx, 'payment_instructions', params.id, { lock: true });
  if (instruction.status !== 'FAILED') fail(409, 'RETRY_NOT_SAFE', `Cannot retry while status is ${instruction.status}`);
  const updated = await setStatus(db, ctx, instruction, 'QUEUED', 'manual retry');
  await deriveBatch(db, ctx, instruction.batch_id);
  return updated;
});

module.exports = r;
