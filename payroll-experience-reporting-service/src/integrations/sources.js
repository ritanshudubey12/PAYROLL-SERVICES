'use strict';
const { call } = require('./upstream');
const { fail } = require('../shared/errors');
const { money, Decimal } = require('../shared/validate');

const total = (lines) => money(lines.reduce((sum, l) => sum.plus(l.amount), new Decimal(0)));

// SS-02 locked results. Mock: run ids ending in 1 are November, others December; ending in 99 is still a draft.
function finalizedResults(ctx, runId) {
  return call('PAYROLL_CORE', `/api/v1/payroll/runs/${runId}/finalized-results`, ctx, () => {
    const november = runId.endsWith('1');
    const result = (n, employee_id, name, department, basic) => {
      const earnings = [{ name: 'Basic', amount: money(basic) }, { name: 'HRA', amount: money(new Decimal(basic).times('0.4')) }];
      const deductions = [{ name: 'PF', amount: '1800.0000' }, { name: 'TDS', amount: '2500.0000' }];
      return {
        payroll_result_id: `${runId}${n}`, employee_id, employee_code: `EMP${employee_id}`, employee_name: name, department,
        designation: 'Engineer', paid_days: november ? 30 : 31, lop_days: 0, earnings, deductions,
        gross: total(earnings), total_deductions: total(deductions), net: money(new Decimal(total(earnings)).minus(total(deductions))),
      };
    };
    return {
      status: runId.endsWith('99') ? 'DRAFT' : 'LOCKED', revision: '1', currency: 'INR', organization_name: 'TriostackOne',
      period_start: november ? '2026-11-01' : '2026-12-01', period_end: november ? '2026-11-30' : '2026-12-31',
      results: [result(1, '10001', 'Asha Verma', 'Engineering', november ? '40000' : '42000'), result(2, '10002', 'Ravi Kumar', '=Finance', '35000')],
    };
  });
}

// SS-01 user-to-employee mapping: self-service never accepts an employee_id from the client.
async function employeeForUser(ctx) {
  const employee = await call('WORKFORCE', `/api/v1/workforce/users/${ctx.user_id}/employee`, ctx, () => (
    { 3001: { employee_id: '10001' }, 3002: { employee_id: '10002' } }[ctx.user_id] || {}));
  if (!employee.employee_id) fail(403, 'NOT_AN_EMPLOYEE', 'No employee is linked to this user');
  return employee.employee_id;
}

const attendance = (ctx, employeeId) => call('WORKFORCE', `/api/v1/workforce/employees/${employeeId}/attendance-summary`, ctx,
  () => ({ employee_id: employeeId, month: '2026-12', present_days: 22, leave_days: 1, lop_days: 0 }));
const benefits = (ctx, employeeId) => call('BENEFITS', `/api/v1/benefits/employees/${employeeId}/statement`, ctx,
  () => ({ employee_id: employeeId, claims: [], loans: [], advances: [] }));
const statutory = (ctx, month) => call('COMPLIANCE', `/api/v1/compliance/liabilities?month=${month}`, ctx,
  () => ({ items: [{ liability: 'PF', month, amount: '3600.0000' }, { liability: 'TDS', month, amount: '5000.0000' }] }));
// Writes are forwarded to the owning service, which does its own authorization and validation.
const submitTaxDeclaration = (ctx, body) => call('COMPLIANCE', '/api/v1/compliance/declarations', ctx, () => ({ status: 'FORWARDED', owner: 'SS-03' }), body);
const submitClaim = (ctx, body) => call('BENEFITS', '/api/v1/benefits/claims', ctx, () => ({ status: 'FORWARDED', owner: 'SS-04' }), body);

module.exports = { finalizedResults, employeeForUser, attendance, benefits, statutory, submitTaxDeclaration, submitClaim };
