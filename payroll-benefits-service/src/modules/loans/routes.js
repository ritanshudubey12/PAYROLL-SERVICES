'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money, Decimal } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const { requireActiveEmployee } = require('../../integrations/workforce');

const r = createRouter();
const APPROVE = 'benefits.loan.approve';

function addMonths(date, months) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

r.post('/loan-policies', { permission: 'benefits.policy.manage', status: 201, idempotent: true }, ({ db, ctx, body }) =>
  s.insert(db, ctx, 'loan_policies', validate(body, { code: 'string', max_amount: 'money', max_installments: 'int', currency: 'currency', effective_from: 'date' })));
r.get('/loan-policies', {}, ({ db, ctx, query }) => s.list(db, ctx, 'loan_policies', query));

r.post('/loan-requests', { status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { policy_id: 'id', employee_id: 'id', amount: 'money', installments: 'int', first_due_date: 'date' });
  const policy = await s.get(db, ctx, 'loan_policies', data.policy_id);
  if (new Decimal(data.amount).gt(policy.max_amount)) fail(422, 'LIMIT_EXCEEDED', 'Amount is above the policy limit');
  if (data.installments > policy.max_installments) fail(422, 'LIMIT_EXCEEDED', 'Too many installments');
  await requireActiveEmployee(ctx, data.employee_id);
  return s.insert(db, ctx, 'loan_requests', { ...data, status: 'REQUESTED' });
});
r.get('/loan-requests', {}, ({ db, ctx, query }) => s.list(db, ctx, 'loan_requests', query));

r.post('/loan-requests/:id/approve', { permission: APPROVE, idempotent: true }, async ({ db, ctx, body, params }) => {
  const request = await s.get(db, ctx, 'loan_requests', params.id, { lock: true });
  s.expectState(request, 'REQUESTED');
  s.checker(ctx, request);
  const data = validate(body, { approved_amount: 'money?', reason: 'string' });
  const principal = new Decimal(data.approved_amount || request.amount);
  if (principal.gt(request.amount)) fail(422, 'LIMIT_EXCEEDED', 'Approved amount cannot exceed requested amount');
  const policy = await s.get(db, ctx, 'loan_policies', request.policy_id);
  await s.update(db, ctx, 'loan_requests', request.id, { status: 'APPROVED', approved_amount: money(principal), reason: data.reason });
  const loan = await s.insert(db, ctx, 'loans', { request_id: request.id, employee_id: request.employee_id, principal: money(principal), currency: policy.currency, status: 'DISBURSEMENT_PENDING' });
  // Zero-interest schedule; the last installment absorbs the rounding difference.
  const base = principal.div(request.installments).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  for (let seq = 1; seq <= request.installments; seq += 1) {
    const amount = seq === request.installments ? principal.minus(base.times(seq - 1)) : base;
    await s.insert(db, ctx, 'loan_installments', { loan_id: loan.id, seq, due_date: addMonths(request.first_due_date, seq - 1), amount: money(amount), status: 'PENDING' });
  }
  await s.record(db, ctx, 'loan.approve', 'loans', loan.id, 'benefits.loan.disbursement_requested', { loan_id: loan.id, amount: loan.principal });
  return loan;
});

r.post('/loan-requests/:id/reject', { permission: APPROVE, idempotent: true }, async ({ db, ctx, body, params }) => {
  const request = await s.get(db, ctx, 'loan_requests', params.id, { lock: true });
  s.expectState(request, 'REQUESTED');
  s.checker(ctx, request);
  const { reason } = validate(body, { reason: 'string' });
  await s.record(db, ctx, 'loan.reject', 'loan_requests', request.id);
  return s.update(db, ctx, 'loan_requests', request.id, { status: 'REJECTED', reason });
});

r.get('/loans', {}, ({ db, ctx, query }) => s.list(db, ctx, 'loans', query));

// Verified SS-05 outcome. A failed payment leaves the loan retryable.
r.post('/loans/:id/disbursement-outcome', { permission: APPROVE, idempotent: true }, async ({ db, ctx, body, params }) => {
  const loan = await s.get(db, ctx, 'loans', params.id, { lock: true });
  s.expectState(loan, 'DISBURSEMENT_PENDING');
  const data = validate(body, { payment_reference: 'string', outcome: 'string' });
  if (!['SUCCEEDED', 'FAILED'].includes(data.outcome)) fail(400, 'VALIDATION_ERROR', 'outcome must be SUCCEEDED or FAILED');
  await s.insert(db, ctx, 'disbursement_refs', { source_type: 'LOAN', source_id: loan.id, ...data });
  return data.outcome === 'SUCCEEDED' ? s.update(db, ctx, 'loans', loan.id, { status: 'ACTIVE' }) : loan;
});

r.get('/loans/:id/installments', {}, async ({ db, ctx, params }) => {
  const loan = await s.get(db, ctx, 'loans', params.id);
  const items = await s.find(db, ctx, 'loan_installments', { loan_id: loan.id }, { order: 'seq' });
  const outstanding = items.reduce((sum, i) => sum.plus(i.amount).minus(i.paid_amount), new Decimal(0));
  return { loan, outstanding: money(outstanding), items };
});

r.post('/loans/:id/repayments', { permission: APPROVE, status: 201, idempotent: true }, async ({ db, ctx, body, params }) => {
  const loan = await s.get(db, ctx, 'loans', params.id, { lock: true });
  s.expectState(loan, 'ACTIVE');
  const data = validate(body, { installment_id: 'id', amount: 'money', reference: 'string' });
  const installment = await s.get(db, ctx, 'loan_installments', data.installment_id, { lock: true });
  if (installment.loan_id !== loan.id) fail(404, 'NOT_FOUND', 'Installment not found for this loan');
  const paid = new Decimal(installment.paid_amount).plus(data.amount);
  if (paid.gt(installment.amount)) fail(422, 'OVERPAYMENT', 'Repayment is larger than the installment balance');
  await s.insert(db, ctx, 'loan_repayment_entries', { loan_id: loan.id, ...data });
  await s.update(db, ctx, 'loan_installments', installment.id, { paid_amount: money(paid), status: paid.eq(installment.amount) ? 'PAID' : 'PARTIAL' });
  const open = (await s.find(db, ctx, 'loan_installments', { loan_id: loan.id })).filter((i) => i.status !== 'PAID');
  if (!open.length) await s.update(db, ctx, 'loans', loan.id, { status: 'CLOSED' });
  await s.record(db, ctx, 'loan.repayment', 'loans', loan.id, 'benefits.repayment.posted', { loan_id: loan.id, amount: data.amount });
  return { loan_id: loan.id, paid_amount: money(paid), loan_status: open.length ? 'ACTIVE' : 'CLOSED' };
});

module.exports = r;
