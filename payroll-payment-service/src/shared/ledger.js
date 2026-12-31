'use strict';
const s = require('./store');

async function setStatus(db, ctx, instruction, status, note) {
  await s.insert(db, ctx, 'payment_status_history', { instruction_id: instruction.id, from_status: instruction.status, to_status: status, note });
  return s.update(db, ctx, 'payment_instructions', instruction.id, { status });
}

// Batch state is derived from its items.
async function deriveBatch(db, ctx, batchId) {
  const items = await s.find(db, ctx, 'payment_instructions', { batch_id: batchId });
  const all = (status) => items.every((i) => i.status === status);
  const any = (...statuses) => items.some((i) => statuses.includes(i.status));
  let status = 'PARTIALLY_COMPLETED';
  if (any('QUEUED', 'SUBMITTED', 'PENDING', 'UNKNOWN')) status = 'PROCESSING';
  else if (all('SUCCEEDED')) status = 'COMPLETED';
  else if (all('FAILED')) status = 'FAILED';
  await s.update(db, ctx, 'payment_batches', batchId, { status });
}

// Applies a verified provider outcome exactly once; the ledger is append-only.
async function settle(db, ctx, instruction, outcome, note) {
  if (!['SUBMITTED', 'PENDING', 'UNKNOWN'].includes(instruction.status)) return instruction;
  const updated = await setStatus(db, ctx, instruction, outcome, note);
  if (outcome === 'SUCCEEDED') {
    await s.insert(db, ctx, 'payment_ledger_entries', { instruction_id: instruction.id, entry_type: 'PAYMENT', amount: instruction.amount, currency: instruction.currency });
  }
  await s.record(db, ctx, 'payment.settle', 'payment_instructions', instruction.id, 'payment.status_changed',
    { instruction_id: instruction.id, status: outcome, source_type: instruction.source_type, source_id: instruction.source_id });
  await deriveBatch(db, ctx, instruction.batch_id);
  return updated;
}
module.exports = { setStatus, deriveBatch, settle };
