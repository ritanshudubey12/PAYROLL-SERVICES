'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate } = require('../../shared/validate');
const { fail } = require('../../shared/errors');

const r = createRouter();
const OPS = 'experience.operations';

// SS-05 payment.status_changed. Duplicates are ignored and older events never overwrite newer ones.
const PAYMENT_STATUSES = ['QUEUED', 'SUBMITTED', 'PENDING', 'UNKNOWN', 'SUCCEEDED', 'FAILED', 'CANCELLED'];
r.post('/events', { permission: 'experience.events.ingest', status: 202, idempotent: true }, async ({ db, ctx, body }) => {
  const event = validate(body, { event_id: 'string', event_type: 'string', occurred_at: 'string', payload: 'object' });
  if (event.event_type !== 'payment.status_changed') fail(422, 'UNSUPPORTED_EVENT', 'Only payment.status_changed is consumed');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(event.occurred_at) || Number.isNaN(Date.parse(event.occurred_at))) fail(400, 'VALIDATION_ERROR', 'occurred_at must be an ISO timestamp');
  const data = validate(event.payload, { employee_id: 'id', payroll_run_id: 'id', status: 'string', amount: 'money', masked_reference: 'string?' });
  if (!PAYMENT_STATUSES.includes(data.status)) fail(400, 'VALIDATION_ERROR', `status must be one of ${PAYMENT_STATUSES.join(', ')}`);
  const seen = await s.find(db, ctx, 'inbox_events', { producer: 'SS-05', event_id: event.event_id });
  if (seen.length) return { result: 'DUPLICATE' };
  await s.insert(db, ctx, 'inbox_events', { producer: 'SS-05', event_id: event.event_id, event_type: event.event_type });
  const [current] = await s.find(db, ctx, 'payment_projections', { payroll_run_id: data.payroll_run_id, employee_id: data.employee_id }, { lock: true });
  if (current && current.occurred_at >= new Date(event.occurred_at)) return { result: 'STALE_IGNORED' };
  if (current) await s.update(db, ctx, 'payment_projections', current.id, { ...data, occurred_at: event.occurred_at });
  else await s.insert(db, ctx, 'payment_projections', { ...data, occurred_at: event.occurred_at });
  return { result: 'APPLIED' };
});

r.get('/jobs/:id', { permission: OPS }, async ({ db, ctx, params }) => {
  const { payload, ...job } = await s.get(db, ctx, 'jobs', params.id);
  return job;
});
r.post('/jobs/:id/retry', { permission: OPS, status: 202, idempotent: true }, async ({ db, ctx, params }) => {
  const job = await s.get(db, ctx, 'jobs', params.id, { lock: true });
  s.expectState(job, 'FAILED');
  await s.record(db, ctx, 'job.retry', 'jobs', job.id);
  const updated = await s.update(db, ctx, 'jobs', job.id, { status: 'QUEUED', error: null });
  return { id: updated.id, status: updated.status };
});
r.get('/projection-status', { permission: OPS }, async ({ db, ctx }) => {
  const count = async (table) => (await s.find(db, ctx, table)).length;
  return { payslips: await count('payslips'), payments: await count('payment_projections'), events_received: await count('inbox_events'), as_of: new Date().toISOString() };
});
r.get('/audit-logs', { permission: 'experience.audit.read' }, ({ db, ctx, query }) => s.list(db, ctx, 'audit_logs', query));
module.exports = r;
