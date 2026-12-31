'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, isId } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const storage = require('../../documents/storage');
const sources = require('../../integrations/sources');

const r = createRouter();
const READ = 'experience.payslip.read';
const GENERATE = 'experience.payslip.generate';

async function queue(db, ctx, payrollRunId, templateId, extra = {}) {
  const source = await sources.finalizedResults(ctx, payrollRunId);
  if (source.status !== 'LOCKED') fail(422, 'SOURCE_NOT_LOCKED', 'Payslips are generated only from locked payroll');
  const template = await s.get(db, ctx, 'document_templates', templateId);
  if (template.status !== 'ACTIVE') fail(422, 'TEMPLATE_NOT_ACTIVE', 'Activate the template first');
  const version = (await s.find(db, ctx, 'template_versions', { template_id: template.id }, { order: 'version_no' })).at(-1);
  // The fetched source is stored with the job, so generation uses an immutable snapshot.
  const job = await s.insert(db, ctx, 'jobs', {
    job_type: 'PAYSLIP', status: 'QUEUED',
    payload: JSON.stringify({ source, payroll_run_id: payrollRunId, template_version_id: version.id, ...extra }),
  });
  return { id: job.id, status: job.status };
}

r.post('/payslip-jobs', { permission: GENERATE, status: 202, idempotent: true }, ({ db, ctx, body }) => {
  const data = validate(body, { payroll_run_id: 'id', template_id: 'id' });
  return queue(db, ctx, data.payroll_run_id, data.template_id);
});

r.get('/payslips', { permission: READ }, ({ db, ctx, query }) => s.list(db, ctx, 'payslips', query));
r.get('/payslips/:id', { permission: READ }, async ({ db, ctx, params }) => {
  const payslip = await s.get(db, ctx, 'payslips', params.id);
  return { ...payslip, versions: await s.find(db, ctx, 'payslip_versions', { payslip_id: payslip.id }, { order: 'version_no' }) };
});
const latest = async (db, ctx, payslip) => (await s.find(db, ctx, 'payslip_versions', { payslip_id: payslip.id }, { order: 'version_no' })).at(-1);

r.get('/payslips/:id/download', { permission: READ }, async ({ db, ctx, params }) => {
  const payslip = await s.get(db, ctx, 'payslips', params.id);
  return storage.read(db, ctx, (await latest(db, ctx, payslip)).file_id);
});

r.post('/payslips/:id/publish', { permission: 'experience.payslip.publish', idempotent: true }, async ({ db, ctx, params }) => {
  const payslip = await s.get(db, ctx, 'payslips', params.id, { lock: true });
  const version = await latest(db, ctx, payslip);
  if (payslip.published_version_id === version.id) fail(409, 'STATE_CONFLICT', 'This version is already published');
  if (process.env.REQUIRE_PAYMENT_BEFORE_PUBLISH === 'true') {
    const [payment] = await s.find(db, ctx, 'payment_projections', { payroll_run_id: payslip.payroll_run_id, employee_id: payslip.employee_id });
    if (payment?.status !== 'SUCCEEDED') fail(422, 'PAYMENT_NOT_VERIFIED', 'Payment is not verified yet');
  }
  await s.record(db, ctx, 'payslip.publish', 'payslips', payslip.id, 'payslip.published', { payslip_id: payslip.id, employee_id: payslip.employee_id });
  return s.update(db, ctx, 'payslips', payslip.id, { status: 'PUBLISHED', published_version_id: version.id });
});

// A correction creates a new version; the previous PDF is never overwritten.
r.post('/payslips/:id/revisions', { permission: GENERATE, status: 202, idempotent: true }, async ({ db, ctx, body, params }) => {
  const data = validate(body, { template_id: 'id', reason: 'string' });
  if (!isId(params.id)) fail(404, 'NOT_FOUND', 'Resource not found');
  const payslip = await s.get(db, ctx, 'payslips', params.id, { lock: true });
  return queue(db, ctx, payslip.payroll_run_id, data.template_id, { payslip_id: payslip.id, reason: data.reason });
});

module.exports = r;
