'use strict';
const s = require('../../shared/store');
const sources = require('../../integrations/sources');
const { monthRows, sum } = require('../../documents/queries');

const CATALOG = {
  SALARY_REGISTER: 'Salary register',
  DEPARTMENT_EXPENSE: 'Department expense',
  EARNINGS_DEDUCTIONS: 'Earnings and deductions',
  STATUTORY: 'Statutory liabilities',
  PAYMENT_RECONCILIATION: 'Payment status',
};

const group = (rows, key) => rows.reduce((map, row) => map.set(row[key], [...(map.get(row[key]) || []), row]), new Map());

async function build(db, ctx, type, month) {
  const title = CATALOG[type];
  const out = (columns, rows) => ({ title, columns, rows });
  if (type === 'STATUTORY') return out(['liability', 'month', 'amount'], (await sources.statutory(ctx, month)).items);
  if (type === 'PAYMENT_RECONCILIATION') {
    const rows = (await s.find(db, ctx, 'payment_projections')).filter((p) => p.occurred_at.toISOString().startsWith(month));
    return out(['employee_id', 'payroll_run_id', 'status', 'amount', 'masked_reference'], rows);
  }
  const results = await monthRows(db, ctx, month);
  if (type === 'SALARY_REGISTER') return out(['employee_code', 'employee_name', 'department', 'gross', 'total_deductions', 'net', 'currency'], results);
  if (type === 'DEPARTMENT_EXPENSE') {
    return out(['department', 'employees', 'gross', 'net'], [...group(results, 'department')].map(([department, rows]) => ({ department, employees: rows.length, gross: sum(rows, 'gross'), net: sum(rows, 'net') })));
  }
  const lines = results.flatMap((r) => [...r.earnings.map((l) => ({ ...l, kind: 'EARNING' })), ...r.deductions.map((l) => ({ ...l, kind: 'DEDUCTION' }))]);
  return out(['kind', 'name', 'amount'], [...group(lines.map((l) => ({ ...l, id: `${l.kind}:${l.name}` })), 'id').values()].map((rows) => ({ kind: rows[0].kind, name: rows[0].name, amount: sum(rows, 'amount') })));
}
module.exports = { CATALOG, build };
