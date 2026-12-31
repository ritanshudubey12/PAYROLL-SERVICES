'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const storage = require('../../documents/storage');
const sources = require('../../integrations/sources');

const r = createRouter();

// Only the caller's own published versions are ever visible here.
async function published(db, ctx) {
  const employee_id = await sources.employeeForUser(ctx);
  const items = [];
  for (const p of await s.find(db, ctx, 'payslips', { employee_id, status: 'PUBLISHED' }, { order: 'period_start DESC, id DESC' })) {
    const version = await s.get(db, ctx, 'payslip_versions', p.published_version_id);
    items.push({ id: p.id, period_start: p.period_start, period_end: p.period_end, currency: p.currency, version_no: version.version_no, document_id: version.file_id, snapshot: version.snapshot });
  }
  return { employee_id, items };
}
const payments = async (db, ctx) => s.find(db, ctx, 'payment_projections', { employee_id: await sources.employeeForUser(ctx) });

r.get('/me/dashboard', {}, async ({ db, ctx }) => {
  const { employee_id, items } = await published(db, ctx);
  return { employee_id, latest_payslip: items[0] || null, payslip_count: items.length, payments: await payments(db, ctx) };
});
r.get('/me/payslips', {}, ({ db, ctx }) => published(db, ctx));
r.get('/me/payslips/:id', {}, async ({ db, ctx, params }) => {
  const payslip = (await published(db, ctx)).items.find((p) => p.id === params.id);
  if (!payslip) fail(404, 'NOT_FOUND', 'Resource not found');
  return payslip;
});
r.get('/me/salary-history', {}, async ({ db, ctx }) => ({
  items: (await published(db, ctx)).items.map((p) => ({ period_start: p.period_start, currency: p.currency, gross: p.snapshot.gross, total_deductions: p.snapshot.total_deductions, net: p.snapshot.net })),
}));
r.get('/me/documents', {}, async ({ db, ctx }) => ({
  items: (await published(db, ctx)).items.map((p) => ({ id: p.document_id, type: 'PAYSLIP', period_start: p.period_start, version_no: p.version_no })),
}));
r.get('/me/documents/:id/download', {}, async ({ db, ctx, params }) => {
  const document = (await published(db, ctx)).items.find((p) => p.document_id === params.id);
  if (!document) fail(404, 'NOT_FOUND', 'Resource not found');
  return storage.read(db, ctx, document.document_id);
});
r.get('/me/attendance', {}, async ({ ctx }) => sources.attendance(ctx, await sources.employeeForUser(ctx)));
r.get('/me/benefits', {}, async ({ ctx }) => sources.benefits(ctx, await sources.employeeForUser(ctx)));
r.get('/me/payments', {}, async ({ db, ctx }) => ({ items: await payments(db, ctx) }));

r.post('/me/tax-declarations', { status: 202, idempotent: true }, async ({ ctx, body }) => {
  const data = validate(body, { financial_year: 'string', declarations: 'array' });
  if (!/^\d{4}-\d{2}$/.test(data.financial_year)) fail(400, 'VALIDATION_ERROR', 'financial_year must look like 2026-27');
  data.declarations = data.declarations.map((d) => validate(d, { section: 'string', amount: 'money' }));
  return sources.submitTaxDeclaration(ctx, { ...data, employee_id: await sources.employeeForUser(ctx) });
});
r.post('/me/reimbursement-claims', { status: 202, idempotent: true }, async ({ ctx, body }) => {
  const data = validate(body, { category_id: 'id', currency: 'currency', payment_channel: 'string', items: 'array' });
  if (!['PAYROLL', 'SEPARATE'].includes(data.payment_channel)) fail(400, 'VALIDATION_ERROR', 'payment_channel must be PAYROLL or SEPARATE');
  data.items = data.items.map((i) => validate(i, { description: 'string', expense_date: 'date', amount: 'money' }));
  // employee_id always comes from the authenticated user, never from the body.
  return sources.submitClaim(ctx, { ...data, employee_id: await sources.employeeForUser(ctx) });
});
r.post('/me/queries', { status: 202, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { subject: 'string', message: 'string' });
  const employee_id = await sources.employeeForUser(ctx);
  await s.record(db, ctx, 'query.route', 'employees', employee_id, 'employee.query.raised', { employee_id, ...data });
  return { status: 'ROUTED' };
});
module.exports = r;
