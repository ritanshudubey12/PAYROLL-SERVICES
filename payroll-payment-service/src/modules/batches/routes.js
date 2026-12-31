'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money, Decimal } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const { encrypt } = require('../../shared/crypto');
const { setStatus } = require('../../shared/ledger');
const sources = require('../../integrations/sources');

const r = createRouter();
// Payroll-channel claims reach SS-05 only through PAYROLL_RUN, so they are never paid twice.
const SOURCE_TYPES = ['PAYROLL_RUN', 'SETTLEMENT', 'ADJUSTMENT', 'BENEFIT_LOAN', 'BENEFIT_ADVANCE', 'BENEFIT_CLAIM_SEPARATE'];

const instructionsOf = (db, ctx, batch, lock = false) => s.find(db, ctx, 'payment_instructions', { batch_id: batch.id }, { lock });
const detail = async (db, ctx, batch) => ({ ...batch, items: await instructionsOf(db, ctx, batch) });

async function lockedSource(ctx, type, id) {
  const source = await sources.lockedSource(ctx, type, id);
  if (source.status !== 'LOCKED') fail(422, 'SOURCE_NOT_LOCKED', 'Only locked sources are payable');
  if (source.currency !== 'INR') fail(422, 'UNSUPPORTED_CURRENCY', 'Only INR is supported');
  return source;
}

async function checkBeneficiaries(db, ctx, items) {
  for (const item of items) {
    const snapshot = await s.get(db, ctx, 'beneficiary_snapshots', item.beneficiary_id);
    const current = await sources.beneficiary(ctx, item.employee_id);
    if (!current.verified || current.version !== snapshot.source_version) {
      fail(422, 'BENEFICIARY_CHANGED', `Bank details of employee ${item.employee_id} changed; create a new batch`);
    }
  }
}

r.post('/batches', { permission: 'payments.batch.create', status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { source_type: 'string', source_id: 'id', funding_account_id: 'id' });
  if (!SOURCE_TYPES.includes(data.source_type)) fail(400, 'VALIDATION_ERROR', `source_type must be one of ${SOURCE_TYPES.join(', ')}`);
  await s.get(db, ctx, 'funding_accounts', data.funding_account_id);
  const source = await lockedSource(ctx, data.source_type, data.source_id);
  const total = source.lines.reduce((sum, l) => sum.plus(l.amount), new Decimal(0));
  const batch = await s.insert(db, ctx, 'payment_batches', { ...data, source_version: source.version, total: money(total), currency: source.currency, status: 'DRAFT' });
  for (const line of source.lines) {
    const bank = await sources.beneficiary(ctx, line.employee_id);
    if (!bank.verified) fail(422, 'BENEFICIARY_UNVERIFIED', `Employee ${line.employee_id} has no verified bank account`);
    const snapshot = await s.insert(db, ctx, 'beneficiary_snapshots', {
      employee_id: line.employee_id, source_version: bank.version, masked_account: `XXXX${bank.account_number.slice(-4)}`,
      encrypted_details: encrypt(JSON.stringify({ name: bank.name, account_number: bank.account_number, ifsc: bank.ifsc })),
    });
    await s.insert(db, ctx, 'payment_instructions', {
      batch_id: batch.id, source_type: data.source_type, source_id: data.source_id, source_line_id: line.line_id,
      employee_id: line.employee_id, beneficiary_id: snapshot.id, amount: money(line.amount), currency: source.currency, status: 'DRAFT',
    });
  }
  await s.record(db, ctx, 'batch.create', 'payment_batches', batch.id);
  return detail(db, ctx, batch);
});
r.get('/batches', { permission: 'payments.read' }, ({ db, ctx, query }) => s.list(db, ctx, 'payment_batches', query));
r.get('/batches/:id', { permission: 'payments.read' }, async ({ db, ctx, params }) => detail(db, ctx, await s.get(db, ctx, 'payment_batches', params.id)));

async function move(db, ctx, batch, status) {
  for (const item of await instructionsOf(db, ctx, batch, true)) await setStatus(db, ctx, item, status);
  await s.record(db, ctx, `batch.${status.toLowerCase()}`, 'payment_batches', batch.id);
  return s.update(db, ctx, 'payment_batches', batch.id, { status });
}
const lock = (db, ctx, id) => s.get(db, ctx, 'payment_batches', id, { lock: true });

r.post('/batches/:id/validate', { permission: 'payments.batch.create', idempotent: true }, async ({ db, ctx, params }) => {
  const batch = await lock(db, ctx, params.id);
  s.expectState(batch, 'DRAFT');
  const source = await lockedSource(ctx, batch.source_type, batch.source_id);
  const total = source.lines.reduce((sum, l) => sum.plus(l.amount), new Decimal(0));
  if (source.version !== batch.source_version || !total.eq(batch.total)) fail(422, 'STALE_SOURCE', 'The source changed; create a new batch');
  await checkBeneficiaries(db, ctx, await instructionsOf(db, ctx, batch));
  const funding = await s.get(db, ctx, 'funding_accounts', batch.funding_account_id);
  if (total.gt(funding.available_balance)) fail(422, 'INSUFFICIENT_FUNDS', 'Funding account balance is too low');
  return move(db, ctx, batch, 'VALIDATED');
});

r.post('/batches/:id/approve', { permission: 'payments.batch.approve', idempotent: true }, async ({ db, ctx, params }) => {
  const batch = await lock(db, ctx, params.id);
  s.expectState(batch, 'VALIDATED');
  s.checker(ctx, batch);
  await s.insert(db, ctx, 'payment_approvals', { batch_id: batch.id, total: batch.total });
  return move(db, ctx, batch, 'APPROVED');
});

r.post('/batches/:id/execute', { permission: 'payments.batch.execute', status: 202, idempotent: true }, async ({ db, ctx, params }) => {
  const batch = await lock(db, ctx, params.id);
  s.expectState(batch, 'APPROVED');
  await checkBeneficiaries(db, ctx, await instructionsOf(db, ctx, batch));
  // The row lock serialises concurrent executions against the same funding account.
  const funding = await s.get(db, ctx, 'funding_accounts', batch.funding_account_id, { lock: true });
  const left = new Decimal(funding.available_balance).minus(batch.total);
  if (left.lt(0)) fail(422, 'INSUFFICIENT_FUNDS', 'Funding account balance is too low');
  await s.update(db, ctx, 'funding_accounts', funding.id, { available_balance: money(left) });
  return move(db, ctx, batch, 'QUEUED');
});

r.post('/batches/:id/cancel', { permission: 'payments.batch.create', idempotent: true }, async ({ db, ctx, params }) => {
  const batch = await lock(db, ctx, params.id);
  s.expectState(batch, 'DRAFT', 'VALIDATED', 'APPROVED');
  return move(db, ctx, batch, 'CANCELLED');
});

module.exports = r;
