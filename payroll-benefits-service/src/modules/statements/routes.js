'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money, Decimal } = require('../../shared/validate');

const r = createRouter();

async function statement(db, ctx, id) {
  const { employee_id } = validate({ employee_id: id }, { employee_id: 'id' });
  const claims = await s.find(db, ctx, 'reimbursement_claims', { employee_id });
  const loans = [];
  for (const loan of await s.find(db, ctx, 'loans', { employee_id })) {
    const installments = await s.find(db, ctx, 'loan_installments', { loan_id: loan.id });
    const outstanding = installments.reduce((sum, i) => sum.plus(i.amount).minus(i.paid_amount), new Decimal(0));
    loans.push({ loan_id: loan.id, status: loan.status, principal: loan.principal, outstanding: money(outstanding) });
  }
  return { employee_id, claims, loans, advances: await s.find(db, ctx, 'advance_requests', { employee_id }) };
}

r.get('/employees/:id/statement', {}, ({ db, ctx, params }) => statement(db, ctx, params.id));

// SS-01 employee.separated: balances are reported for manual full-and-final review, never auto-deducted.
r.post('/employees/:id/exit-review', { permission: 'benefits.snapshot.consume', idempotent: true }, async ({ db, ctx, params }) => {
  const result = await statement(db, ctx, params.id);
  await s.record(db, ctx, 'employee.exit_review', 'employees', result.employee_id, 'benefits.exit_balance.prepared', { employee_id: result.employee_id });
  return { ...result, review_status: 'MANUAL_REVIEW_REQUIRED' };
});

module.exports = r;
