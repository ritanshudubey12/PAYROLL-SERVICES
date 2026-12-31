'use strict';
const crypto = require('crypto');
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money, Decimal } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const { setStatus } = require('../../shared/ledger');

const r = createRouter();
const MANAGE = 'payments.reconciliation.manage';
const APPROVE = 'payments.reconciliation.approve';

r.post('/statements/imports', { permission: MANAGE, status: 202, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { funding_account_id: 'id', entries: 'array' });
  await s.get(db, ctx, 'funding_accounts', data.funding_account_id);
  const entries = data.entries.map((e) => validate(e, { reference: 'string', direction: 'string', value_date: 'date', amount: 'money', currency: 'currency' }));
  if (entries.some((e) => !['DEBIT', 'CREDIT'].includes(e.direction))) fail(400, 'VALIDATION_ERROR', 'direction must be DEBIT or CREDIT');
  const file_hash = crypto.createHash('sha256').update(JSON.stringify([data.funding_account_id, entries])).digest('hex');
  const imported = await s.insert(db, ctx, 'statement_imports', { funding_account_id: data.funding_account_id, file_hash, entry_count: entries.length, status: 'IMPORTED' });
  for (const e of entries) await s.insert(db, ctx, 'statement_entries', { import_id: imported.id, funding_account_id: data.funding_account_id, ...e, amount: money(e.amount), status: 'UNMATCHED' });
  return imported;
});

r.post('/reconciliations', { permission: MANAGE, status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { funding_account_id: 'id', period_start: 'date', period_end: 'date' });
  await s.get(db, ctx, 'funding_accounts', data.funding_account_id);
  return s.insert(db, ctx, 'reconciliation_periods', { ...data, status: 'OPEN' });
});

async function openPeriod(db, ctx, id) {
  const period = await s.get(db, ctx, 'reconciliation_periods', id, { lock: true });
  s.expectState(period, 'OPEN');
  return period;
}

async function reverse(db, ctx, instruction, entry) {
  await setStatus(db, ctx, instruction, 'REVERSED', 'bank credit on statement');
  await s.insert(db, ctx, 'payment_reversals', { instruction_id: instruction.id, entry_id: entry.id, amount: entry.amount });
  await s.insert(db, ctx, 'payment_ledger_entries', { instruction_id: instruction.id, entry_type: 'REVERSAL', amount: entry.amount, currency: entry.currency });
  await s.record(db, ctx, 'payment.reverse', 'payment_instructions', instruction.id, 'payment.reversed', { instruction_id: instruction.id });
}

// Exact provider reference + amount + currency. Anything else goes to the exception queue.
r.post('/reconciliations/:id/match', { permission: MANAGE, idempotent: true }, async ({ db, ctx, params }) => {
  const period = await openPeriod(db, ctx, params.id);
  const entries = await s.find(db, ctx, 'statement_entries', { funding_account_id: period.funding_account_id, status: 'UNMATCHED' }, { lock: true });
  let matched = 0;
  let exceptions = 0;
  for (const entry of entries.filter((e) => e.value_date >= period.period_start && e.value_date <= period.period_end)) {
    const [attempt] = await s.find(db, ctx, 'payment_attempts', { provider_reference: entry.reference });
    const instruction = attempt && await s.get(db, ctx, 'payment_instructions', attempt.instruction_id, { lock: true });
    let reason = null;
    if (!instruction) reason = 'UNKNOWN_REFERENCE';
    else if (!new Decimal(entry.amount).eq(instruction.amount) || entry.currency !== instruction.currency) reason = 'AMOUNT_MISMATCH';
    else if (instruction.status !== 'SUCCEEDED') reason = `PAYMENT_${instruction.status}`;
    else if (entry.direction === 'DEBIT' && (await s.find(db, ctx, 'reconciliation_matches', { instruction_id: instruction.id })).length) reason = 'DUPLICATE_DEBIT';
    if (reason) {
      await s.insert(db, ctx, 'reconciliation_exceptions', { period_id: period.id, entry_id: entry.id, reason, status: 'OPEN' });
      await s.update(db, ctx, 'statement_entries', entry.id, { status: 'EXCEPTION' });
      exceptions += 1;
    } else {
      if (entry.direction === 'CREDIT') await reverse(db, ctx, instruction, entry);
      else await s.insert(db, ctx, 'reconciliation_matches', { period_id: period.id, entry_id: entry.id, instruction_id: instruction.id, method: 'AUTO' });
      await s.update(db, ctx, 'statement_entries', entry.id, { status: 'MATCHED' });
      matched += 1;
    }
  }
  return { matched, exceptions };
});

r.get('/reconciliations/:id/exceptions', { permission: MANAGE }, async ({ db, ctx, params }) => {
  const period = await s.get(db, ctx, 'reconciliation_periods', params.id);
  return { items: await s.find(db, ctx, 'reconciliation_exceptions', { period_id: period.id }) };
});

r.post('/exceptions/:id/resolve', { permission: MANAGE, idempotent: true }, async ({ db, ctx, body, params }) => {
  const exception = await s.get(db, ctx, 'reconciliation_exceptions', params.id, { lock: true });
  s.expectState(exception, 'OPEN');
  const data = validate(body, { resolution: 'string', note: 'string', instruction_id: 'id?' });
  if (!['CARRY_FORWARD', 'MANUAL_MATCH'].includes(data.resolution)) fail(400, 'VALIDATION_ERROR', 'resolution must be CARRY_FORWARD or MANUAL_MATCH');
  if (data.resolution === 'MANUAL_MATCH') {
    if (!data.instruction_id) fail(400, 'VALIDATION_ERROR', 'instruction_id is required');
    await s.get(db, ctx, 'payment_instructions', data.instruction_id);
  }
  return s.update(db, ctx, 'reconciliation_exceptions', exception.id, { ...data, status: 'PROPOSED', resolved_by: ctx.user_id });
});

r.post('/exceptions/:id/approve', { permission: APPROVE, idempotent: true }, async ({ db, ctx, params }) => {
  const exception = await s.get(db, ctx, 'reconciliation_exceptions', params.id, { lock: true });
  s.expectState(exception, 'PROPOSED');
  if (exception.resolved_by === ctx.user_id) fail(403, 'SELF_APPROVAL', 'The proposer cannot approve the resolution');
  if (exception.resolution === 'MANUAL_MATCH') {
    await s.insert(db, ctx, 'reconciliation_matches', { period_id: exception.period_id, entry_id: exception.entry_id, instruction_id: exception.instruction_id, method: 'MANUAL' });
    await s.update(db, ctx, 'statement_entries', exception.entry_id, { status: 'MATCHED' });
  }
  await s.record(db, ctx, 'exception.approve', 'reconciliation_exceptions', exception.id);
  return s.update(db, ctx, 'reconciliation_exceptions', exception.id, { status: exception.resolution === 'CARRY_FORWARD' ? 'CARRIED_FORWARD' : 'RESOLVED' });
});

r.post('/reconciliations/:id/close', { permission: APPROVE, idempotent: true }, async ({ db, ctx, params }) => {
  const period = await openPeriod(db, ctx, params.id);
  const unresolved = (await s.find(db, ctx, 'reconciliation_exceptions', { period_id: period.id })).filter((e) => ['OPEN', 'PROPOSED'].includes(e.status));
  if (unresolved.length) fail(409, 'UNRESOLVED_EXCEPTIONS', `${unresolved.length} exceptions are not resolved`);
  await s.record(db, ctx, 'reconciliation.close', 'reconciliation_periods', period.id, 'payment.reconciliation.completed', { period_id: period.id });
  return s.update(db, ctx, 'reconciliation_periods', period.id, { status: 'CLOSED' });
});

module.exports = r;
