'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money, Decimal } = require('../../shared/validate');
const { fail } = require('../../shared/errors');

const r = createRouter();
const READ = 'benefits.snapshot.read';
const CONSUME = 'benefits.snapshot.consume';

// Collects everything due that no other active snapshot already holds.
async function collect(db, ctx, periodEnd) {
  const items = [];
  for (const c of await s.find(db, ctx, 'reimbursement_claims', { status: 'APPROVED', payment_channel: 'PAYROLL' }, { lock: true })) {
    items.push({ employee_id: c.employee_id, source_type: 'REIMBURSEMENT', source_id: c.id, direction: 'EARNING', amount: c.approved_amount, currency: c.currency });
  }
  for (const loan of await s.find(db, ctx, 'loans', { status: 'ACTIVE' }, { lock: true })) {
    for (const i of await s.find(db, ctx, 'loan_installments', { loan_id: loan.id })) {
      if (i.status === 'PAID' || i.due_date > periodEnd) continue;
      items.push({ employee_id: loan.employee_id, source_type: 'LOAN_INSTALLMENT', source_id: i.id, direction: 'DEDUCTION', amount: money(new Decimal(i.amount).minus(i.paid_amount)), currency: loan.currency });
    }
  }
  for (const a of await s.find(db, ctx, 'advance_requests', { status: 'ACTIVE' }, { lock: true })) {
    for (const e of await s.find(db, ctx, 'advance_recovery_entries', { advance_id: a.id, status: 'PENDING' })) {
      if (e.due_date <= periodEnd) items.push({ employee_id: a.employee_id, source_type: 'ADVANCE_RECOVERY', source_id: e.id, direction: 'DEDUCTION', amount: e.amount, currency: a.currency });
    }
  }
  const held = new Set((await s.find(db, ctx, 'payroll_input_items', { active: true })).map((i) => `${i.source_type}:${i.source_id}`));
  return items.filter((i) => !held.has(`${i.source_type}:${i.source_id}`));
}

const itemsOf = (db, ctx, snapshot) => s.find(db, ctx, 'payroll_input_items', { snapshot_id: snapshot.id });
const detail = async (db, ctx, snapshot) => ({ ...snapshot, items: await itemsOf(db, ctx, snapshot) });

r.post('/payroll-snapshots', { permission: CONSUME, status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { period_start: 'date', period_end: 'date' });
  if (data.period_end < data.period_start) fail(422, 'INVALID_PERIOD', 'period_end is before period_start');
  const items = await collect(db, ctx, data.period_end);
  if (!items.length) fail(422, 'NOTHING_TO_SNAPSHOT', 'There are no approved inputs for this period');
  const snapshot = await s.insert(db, ctx, 'payroll_input_snapshots', { ...data, status: 'FINALIZED' });
  for (const item of items) await s.insert(db, ctx, 'payroll_input_items', { snapshot_id: snapshot.id, ...item });
  await s.record(db, ctx, 'snapshot.create', 'payroll_input_snapshots', snapshot.id, 'benefits.payroll_snapshot.created', { snapshot_id: snapshot.id });
  return detail(db, ctx, snapshot);
});
r.get('/payroll-snapshots', { permission: READ }, ({ db, ctx, query }) => s.list(db, ctx, 'payroll_input_snapshots', query));
r.get('/payroll-snapshots/:id', { permission: READ }, async ({ db, ctx, params }) => detail(db, ctx, await s.get(db, ctx, 'payroll_input_snapshots', params.id)));

async function locked(db, ctx, id, payRunId, state) {
  const snapshot = await s.get(db, ctx, 'payroll_input_snapshots', id, { lock: true });
  s.expectState(snapshot, state);
  if (payRunId && snapshot.pay_run_id !== payRunId) fail(409, 'RESERVATION_CONFLICT', 'Snapshot is reserved by another pay run');
  return snapshot;
}
const setClaims = async (db, ctx, items, changes) => {
  for (const item of items.filter((i) => i.source_type === 'REIMBURSEMENT')) await s.update(db, ctx, 'reimbursement_claims', item.source_id, changes);
};

r.post('/payroll-snapshots/:id/reserve', { permission: CONSUME, idempotent: true }, async ({ db, ctx, body, params }) => {
  const { pay_run_id } = validate(body, { pay_run_id: 'id' });
  const snapshot = await locked(db, ctx, params.id, null, 'FINALIZED');
  await setClaims(db, ctx, await itemsOf(db, ctx, snapshot), { status: 'RESERVED' });
  return s.update(db, ctx, 'payroll_input_snapshots', snapshot.id, { status: 'RESERVED', pay_run_id });
});

r.post('/payroll-snapshots/:id/consume', { permission: CONSUME, idempotent: true }, async ({ db, ctx, body, params }) => {
  const { pay_run_id } = validate(body, { pay_run_id: 'id' });
  const snapshot = await locked(db, ctx, params.id, pay_run_id, 'RESERVED');
  const items = await itemsOf(db, ctx, snapshot);
  await setClaims(db, ctx, items, { status: 'SETTLED', payment_status: 'IN_PAYROLL' });
  for (const item of items) {
    if (item.source_type === 'LOAN_INSTALLMENT') {
      const installment = await s.get(db, ctx, 'loan_installments', item.source_id, { lock: true });
      await s.insert(db, ctx, 'loan_repayment_entries', { loan_id: installment.loan_id, installment_id: installment.id, amount: item.amount, reference: `PAYRUN-${pay_run_id}-${installment.id}` });
      await s.update(db, ctx, 'loan_installments', installment.id, { paid_amount: installment.amount, status: 'PAID' });
      const open = (await s.find(db, ctx, 'loan_installments', { loan_id: installment.loan_id })).filter((i) => i.status !== 'PAID');
      if (!open.length) await s.update(db, ctx, 'loans', installment.loan_id, { status: 'CLOSED' });
    } else if (item.source_type === 'ADVANCE_RECOVERY') {
      const entry = await s.update(db, ctx, 'advance_recovery_entries', item.source_id, { status: 'RECOVERED' });
      await s.update(db, ctx, 'advance_requests', entry.advance_id, { status: 'CLOSED' });
    }
  }
  await s.insert(db, ctx, 'payroll_consumptions', { snapshot_id: snapshot.id, pay_run_id });
  await s.record(db, ctx, 'snapshot.consume', 'payroll_input_snapshots', snapshot.id, 'benefits.payroll_input.consumed', { snapshot_id: snapshot.id, pay_run_id });
  return s.update(db, ctx, 'payroll_input_snapshots', snapshot.id, { status: 'CONSUMED' });
});

r.post('/payroll-snapshots/:id/release', { permission: CONSUME, idempotent: true }, async ({ db, ctx, body, params }) => {
  const { pay_run_id } = validate(body, { pay_run_id: 'id' });
  const snapshot = await locked(db, ctx, params.id, pay_run_id, 'RESERVED');
  const items = await itemsOf(db, ctx, snapshot);
  await setClaims(db, ctx, items, { status: 'APPROVED' });
  for (const item of items) await s.update(db, ctx, 'payroll_input_items', item.id, { active: false });
  await s.record(db, ctx, 'snapshot.release', 'payroll_input_snapshots', snapshot.id);
  return s.update(db, ctx, 'payroll_input_snapshots', snapshot.id, { status: 'RELEASED' });
});

module.exports = r;
