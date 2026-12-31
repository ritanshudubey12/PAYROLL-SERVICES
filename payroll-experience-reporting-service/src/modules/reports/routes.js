'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money, Decimal } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const storage = require('../../documents/storage');
const { monthRows, totals } = require('../../documents/queries');
const { CATALOG } = require('./definitions');

const r = createRouter();
const RUN = 'experience.report.run';
const month = (value, name) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || '')) fail(400, 'VALIDATION_ERROR', `${name} must be YYYY-MM`);
  return value;
};

r.get('/reports/catalog', { permission: RUN }, () => ({ items: Object.entries(CATALOG).map(([type, title]) => ({ type, title, formats: ['CSV', 'XLSX', 'PDF'] })) }));

r.post('/report-jobs', { permission: RUN, status: 202, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { report_type: 'string', format: 'string', month: 'string' });
  month(data.month, 'month');
  if (!CATALOG[data.report_type]) fail(422, 'UNKNOWN_REPORT', 'See /reports/catalog');
  if (!['CSV', 'XLSX', 'PDF'].includes(data.format)) fail(422, 'UNKNOWN_FORMAT', 'format must be CSV, XLSX or PDF');
  const job = await s.insert(db, ctx, 'jobs', { job_type: 'REPORT', status: 'QUEUED', payload: JSON.stringify(data) });
  return { id: job.id, status: job.status };
});

async function reportJob(db, ctx, id) {
  const job = await s.get(db, ctx, 'jobs', id);
  if (job.job_type !== 'REPORT') fail(404, 'NOT_FOUND', 'Resource not found');
  return job;
}
r.get('/report-jobs/:id', { permission: RUN }, ({ db, ctx, params }) => reportJob(db, ctx, params.id));
r.get('/report-jobs/:id/download', { permission: RUN }, async ({ db, ctx, params }) => {
  const job = await reportJob(db, ctx, params.id);
  s.expectState(job, 'COMPLETED');
  return storage.read(db, ctx, job.result.file_id);
});

r.get('/analytics/summary', { permission: RUN }, async ({ db, ctx, query }) => {
  const rows = await monthRows(db, ctx, month(query.month, 'month'));
  return { month: query.month, currency: 'INR', complete: rows.length > 0, as_of: new Date().toISOString(), ...totals(rows) };
});
r.get('/analytics/variance', { permission: RUN }, async ({ db, ctx, query }) => {
  const from = totals(await monthRows(db, ctx, month(query.from, 'from')));
  const to = totals(await monthRows(db, ctx, month(query.to, 'to')));
  if (!from.employees || !to.employees) fail(422, 'INCOMPLETE_DATA', 'Both months need payroll data');
  return { from: { month: query.from, ...from }, to: { month: query.to, ...to }, net_change: money(new Decimal(to.net).minus(from.net)) };
});
module.exports = r;
