'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, Decimal } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const { requireActiveEmployee } = require('../../integrations/workforce');

const r = createRouter();
const APPROVE = 'benefits.loan.approve';

r.post('/advance-policies', { permission: 'benefits.policy.manage', status: 201, idempotent: true }, ({ db, ctx, body }) =>
  s.insert(db, ctx, 'advance_policies', validate(body, { code: 'string', max_amount: 'money', currency: 'currency', effective_from: 'date' })));
r.get('/advance-policies', {}, ({ db, ctx, query }) => s.list(db, ctx, 'advance_policies', query));

r.post('/advance-requests', { status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { policy_id: 'id', employee_id: 'id', amount: 'money', recovery_date: 'date' });
  const policy = await s.get(db, ctx, 'advance_policies', data.policy_id);
  if (new Decimal(data.amount).gt(policy.max_amount)) fail(422, 'LIMIT_EXCEEDED', 'Amount is above the policy limit');
  await requireActiveEmployee(ctx, data.employee_id);
  return s.insert(db, ctx, 'advance_requests', { ...data, currency: policy.currency, status: 'REQUESTED' });
});
r.get('/advance-requests', {}, ({ db, ctx, query }) => s.list(db, ctx, 'advance_requests', query));

for (const [action, status] of [['approve', 'DISBURSEMENT_PENDING'], ['reject', 'REJECTED']]) {
  r.post(`/advance-requests/:id/${action}`, { permission: APPROVE, idempotent: true }, async ({ db, ctx, body, params }) => {
    const request = await s.get(db, ctx, 'advance_requests', params.id, { lock: true });
    s.expectState(request, 'REQUESTED');
    s.checker(ctx, request);
    const { reason } = validate(body, { reason: 'string' });
    const event = action === 'approve' ? 'benefits.advance.disbursement_requested' : undefined;
    await s.record(db, ctx, `advance.${action}`, 'advance_requests', request.id, event, { advance_id: request.id, amount: request.amount });
    return s.update(db, ctx, 'advance_requests', request.id, { status, reason });
  });
}

r.post('/advance-requests/:id/disbursement-outcome', { permission: APPROVE, idempotent: true }, async ({ db, ctx, body, params }) => {
  const request = await s.get(db, ctx, 'advance_requests', params.id, { lock: true });
  s.expectState(request, 'DISBURSEMENT_PENDING');
  const data = validate(body, { payment_reference: 'string', outcome: 'string' });
  if (!['SUCCEEDED', 'FAILED'].includes(data.outcome)) fail(400, 'VALIDATION_ERROR', 'outcome must be SUCCEEDED or FAILED');
  await s.insert(db, ctx, 'disbursement_refs', { source_type: 'ADVANCE', source_id: request.id, ...data });
  if (data.outcome === 'FAILED') return request;
  await s.insert(db, ctx, 'advance_recovery_entries', { advance_id: request.id, due_date: request.recovery_date, amount: request.amount, status: 'PENDING' });
  return s.update(db, ctx, 'advance_requests', request.id, { status: 'ACTIVE' });
});

r.get('/advance-requests/:id/recovery', {}, async ({ db, ctx, params }) => {
  const request = await s.get(db, ctx, 'advance_requests', params.id);
  return { advance: request, items: await s.find(db, ctx, 'advance_recovery_entries', { advance_id: request.id }) };
});

module.exports = r;
