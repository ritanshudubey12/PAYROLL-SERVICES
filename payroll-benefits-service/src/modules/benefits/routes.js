'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money, Decimal } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const { requireActiveEmployee } = require('../../integrations/workforce');

const r = createRouter();
const MANAGE = 'benefits.policy.manage';

async function balance(db, ctx, enrollmentId) {
  const rows = await s.find(db, ctx, 'benefit_ledger', { enrollment_id: enrollmentId });
  return rows.reduce((sum, e) => (e.entry_type === 'CREDIT' ? sum.plus(e.amount) : sum.minus(e.amount)), new Decimal(0));
}

r.post('/categories', { permission: MANAGE, status: 201, idempotent: true }, ({ db, ctx, body }) =>
  s.insert(db, ctx, 'benefit_categories', validate(body, { code: 'string', name: 'string' })));
r.get('/categories', {}, ({ db, ctx, query }) => s.list(db, ctx, 'benefit_categories', query));

r.post('/plans', { permission: MANAGE, status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { category_id: 'id', code: 'string', name: 'string', annual_limit: 'money', currency: 'currency', effective_from: 'date' });
  await s.get(db, ctx, 'benefit_categories', data.category_id);
  const plan = await s.insert(db, ctx, 'benefit_plans', { ...data, status: 'ACTIVE' });
  await s.record(db, ctx, 'plan.create', 'benefit_plans', plan.id);
  return plan;
});
r.get('/plans', {}, ({ db, ctx, query }) => s.list(db, ctx, 'benefit_plans', query));

r.patch('/plans/:id', { permission: MANAGE }, async ({ db, ctx, body, params, req }) => {
  const plan = await s.get(db, ctx, 'benefit_plans', params.id, { lock: true });
  const match = req.headers['if-match'];
  if (!match) fail(412, 'VERSION_REQUIRED', 'Header If-Match is required');
  if (match !== plan.version) fail(412, 'VERSION_MISMATCH', 'Plan was changed by someone else');
  const data = validate(body, { name: 'string?', annual_limit: 'money?', effective_from: 'date?' });
  const updated = await s.update(db, ctx, 'benefit_plans', plan.id, data);
  await s.record(db, ctx, 'plan.update', 'benefit_plans', plan.id);
  return updated;
});

r.post('/plans/:id/eligibility-rules', { permission: MANAGE, status: 201, idempotent: true }, async ({ db, ctx, body, params }) => {
  const plan = await s.get(db, ctx, 'benefit_plans', params.id);
  const data = validate(body, { rule_type: 'string', rule_value: 'string' });
  if (data.rule_type !== 'EMPLOYMENT_STATUS') fail(422, 'UNSUPPORTED_RULE', 'Only EMPLOYMENT_STATUS rules are supported');
  return s.insert(db, ctx, 'benefit_eligibility_rules', { plan_id: plan.id, ...data });
});

r.post('/enrollments', { permission: MANAGE, status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { plan_id: 'id', employee_id: 'id', effective_from: 'date' });
  const plan = await s.get(db, ctx, 'benefit_plans', data.plan_id);
  const employee = await requireActiveEmployee(ctx, data.employee_id);
  const rules = await s.find(db, ctx, 'benefit_eligibility_rules', { plan_id: plan.id });
  if (rules.some((rule) => rule.rule_value !== employee.status)) fail(422, 'EMPLOYEE_NOT_ELIGIBLE', 'Employee does not meet the plan rules');
  const enrollment = await s.insert(db, ctx, 'benefit_enrollments', { ...data, status: 'ACTIVE' });
  await s.insert(db, ctx, 'benefit_ledger', { enrollment_id: enrollment.id, employee_id: data.employee_id, entry_type: 'CREDIT', amount: plan.annual_limit, note: 'Annual entitlement' });
  await s.record(db, ctx, 'benefit.enroll', 'benefit_enrollments', enrollment.id);
  return enrollment;
});
r.get('/enrollments', {}, ({ db, ctx, query }) => s.list(db, ctx, 'benefit_enrollments', query));

r.post('/elections', { status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { enrollment_id: 'id', component: 'string', amount: 'money' });
  // Row lock makes concurrent elections wait, so the balance cannot be overspent.
  const enrollment = await s.get(db, ctx, 'benefit_enrollments', data.enrollment_id, { lock: true });
  if ((await balance(db, ctx, enrollment.id)).lt(data.amount)) fail(422, 'ENTITLEMENT_EXCEEDED', 'Amount exceeds the available entitlement');
  const election = await s.insert(db, ctx, 'benefit_elections', { ...data, employee_id: enrollment.employee_id });
  await s.insert(db, ctx, 'benefit_ledger', { enrollment_id: enrollment.id, employee_id: enrollment.employee_id, entry_type: 'DEBIT', amount: data.amount, note: data.component });
  return election;
});

r.get('/employees/:id/entitlements', {}, async ({ db, ctx, params }) => {
  const { employee_id } = validate({ employee_id: params.id }, { employee_id: 'id' });
  const items = [];
  for (const e of await s.find(db, ctx, 'benefit_enrollments', { employee_id })) {
    items.push({ enrollment_id: e.id, plan_id: e.plan_id, available: money(await balance(db, ctx, e.id)) });
  }
  return { employee_id, items };
});

module.exports = r;
