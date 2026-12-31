'use strict';
const pay = { payment_reference: 'PAY-{{$guid}}', outcome: 'SUCCEEDED' };
const ok = { reason: 'Verified by checker' };
const reserve = { pay_run_id: '80001' };
const period = { period_start: '2026-12-01', period_end: '2026-12-31' };
const claim = (channel, description, amount) => ({ category_id: '{{expense_category_id}}', employee_id: '10001', currency: 'INR', payment_channel: channel, items: [{ description, expense_date: '2026-12-10', amount }] });
const receipt = (letter) => ({ file_name: `${letter}.pdf`, content_type: 'application/pdf', checksum: letter.repeat(64), size_bytes: '2048' });
const loan = (employee, amount, installments, due) => ({ policy_id: '{{loan_policy_id}}', employee_id: employee, amount, installments, first_due_date: due });
const advance = (employee, amount, date) => ({ policy_id: '{{advance_policy_id}}', employee_id: employee, amount, recovery_date: date });

module.exports = {
  '00 Health': [
    ['Health', 'GET', '/health', { noContext: true }],
    ['Ready', 'GET', '/ready', { noContext: true }],
  ],
  '01 Benefits': [
    ['Create category', 'POST', '/categories', { body: { code: 'MED', name: 'Medical' }, save: { category_id: 'id' } }],
    ['List categories', 'GET', '/categories'],
    ['Create plan', 'POST', '/plans', { body: { category_id: '{{category_id}}', code: 'MED-2026', name: 'Medical 2026', annual_limit: '50000.00', currency: 'INR', effective_from: '2026-01-01' }, save: { plan_id: 'id', plan_version: 'version' } }],
    ['List plans', 'GET', '/plans'],
    ['Update plan', 'PATCH', '/plans/{{plan_id}}', { headers: { 'If-Match': '{{plan_version}}' }, body: { name: 'Medical 2026 (revised)' } }],
    ['Add eligibility rule', 'POST', '/plans/{{plan_id}}/eligibility-rules', { body: { rule_type: 'EMPLOYMENT_STATUS', rule_value: 'ACTIVE' } }],
    ['Enroll employee', 'POST', '/enrollments', { body: { plan_id: '{{plan_id}}', employee_id: '10001', effective_from: '2026-01-01' }, save: { enrollment_id: 'id' } }],
    ['List enrollments', 'GET', '/enrollments'],
    ['Flexi election', 'POST', '/elections', { body: { enrollment_id: '{{enrollment_id}}', component: 'DENTAL', amount: '5000.00' } }],
    ['Entitlements', 'GET', '/employees/10001/entitlements', { test: ["pm.test('balance', () => pm.expect(pm.response.json().data.items[0].available).to.eql('45000.0000'));"] }],
  ],
  '02 Reimbursements': [
    ['Create expense category', 'POST', '/expense-categories', { body: { code: 'TRAVEL', name: 'Travel', per_claim_limit: '10000.00', receipt_required: true, taxable: false }, save: { expense_category_id: 'id' } }],
    ['List expense categories', 'GET', '/expense-categories'],
    ['Create claim', 'POST', '/claims', { body: claim('PAYROLL', 'Cab', '1500.00'), save: { claim_id: 'id' } }],
    ['Add receipt', 'POST', '/claims/{{claim_id}}/receipts', { body: receipt('a') }],
    ['Submit claim', 'POST', '/claims/{{claim_id}}/submit', { status: 200 }],
    ['Approve claim (checker)', 'POST', '/claims/{{claim_id}}/approve', { status: 200, checker: true, body: ok }],
    ['Get claim', 'GET', '/claims/{{claim_id}}'],
    ['Create second claim', 'POST', '/claims', { body: claim('SEPARATE', 'Train', '700.00'), save: { claim2_id: 'id' } }],
    ['Add receipt to second claim', 'POST', '/claims/{{claim2_id}}/receipts', { body: receipt('b') }],
    ['Submit second claim', 'POST', '/claims/{{claim2_id}}/submit', { status: 200 }],
    ['Reject second claim', 'POST', '/claims/{{claim2_id}}/reject', { status: 200, checker: true, body: { reason: 'Wrong date' } }],
    ['Create third claim', 'POST', '/claims', { body: claim('SEPARATE', 'Bus', '100.00'), save: { claim3_id: 'id' } }],
    ['Cancel third claim', 'POST', '/claims/{{claim3_id}}/cancel', { status: 200 }],
    ['List claims', 'GET', '/claims'],
  ],
  '03 Loans': [
    ['Create loan policy', 'POST', '/loan-policies', { body: { code: 'PL', max_amount: '100000.00', max_installments: 12, currency: 'INR', effective_from: '2026-01-01' }, save: { loan_policy_id: 'id' } }],
    ['List loan policies', 'GET', '/loan-policies'],
    ['Apply loan', 'POST', '/loan-requests', { body: loan('10001', '6000.00', 3, '2026-12-31'), save: { loan_request_id: 'id' } }],
    ['List loan requests', 'GET', '/loan-requests'],
    ['Approve loan (checker)', 'POST', '/loan-requests/{{loan_request_id}}/approve', { status: 200, checker: true, body: ok, save: { loan_id: 'id' } }],
    ['Apply second loan', 'POST', '/loan-requests', { body: loan('10002', '3000.00', 1, '2027-01-31'), save: { loan_request2_id: 'id' } }],
    ['Reject second loan', 'POST', '/loan-requests/{{loan_request2_id}}/reject', { status: 200, checker: true, body: { reason: 'Policy mismatch' } }],
    ['Disbursement succeeded', 'POST', '/loans/{{loan_id}}/disbursement-outcome', { status: 200, checker: true, body: pay }],
    ['List loans', 'GET', '/loans'],
    ['Installment schedule', 'GET', '/loans/{{loan_id}}/installments', { save: { installment_id: 'items[0].id' } }],
    ['Partial repayment', 'POST', '/loans/{{loan_id}}/repayments', { checker: true, body: { installment_id: '{{installment_id}}', amount: '500.00', reference: 'RCPT-{{$guid}}' } }],
  ],
  '04 Salary advances': [
    ['Create advance policy', 'POST', '/advance-policies', { body: { code: 'ADV', max_amount: '20000.00', currency: 'INR', effective_from: '2026-01-01' }, save: { advance_policy_id: 'id' } }],
    ['List advance policies', 'GET', '/advance-policies'],
    ['Request advance', 'POST', '/advance-requests', { body: advance('10001', '500.00', '2026-12-31'), save: { advance_id: 'id' } }],
    ['List advance requests', 'GET', '/advance-requests'],
    ['Approve advance (checker)', 'POST', '/advance-requests/{{advance_id}}/approve', { status: 200, checker: true, body: ok }],
    ['Request second advance', 'POST', '/advance-requests', { body: advance('10002', '900.00', '2027-01-31'), save: { advance2_id: 'id' } }],
    ['Reject second advance', 'POST', '/advance-requests/{{advance2_id}}/reject', { status: 200, checker: true, body: { reason: 'Not eligible' } }],
    ['Advance disbursement succeeded', 'POST', '/advance-requests/{{advance_id}}/disbursement-outcome', { status: 200, checker: true, body: pay }],
    ['Recovery schedule', 'GET', '/advance-requests/{{advance_id}}/recovery'],
  ],
  '05 Payroll integration': [
    ['Generate snapshot', 'POST', '/payroll-snapshots', { body: period, save: { snapshot_id: 'id' } }],
    ['List snapshots', 'GET', '/payroll-snapshots'],
    ['Get snapshot (payroll-core token)', 'GET', '/payroll-snapshots/{{snapshot_id}}', { auth: { variable: 'payroll_core_token' } }],
    ['Reserve', 'POST', '/payroll-snapshots/{{snapshot_id}}/reserve', { status: 200, body: reserve }],
    ['Release', 'POST', '/payroll-snapshots/{{snapshot_id}}/release', { status: 200, body: reserve }],
    ['Generate new snapshot', 'POST', '/payroll-snapshots', { body: period, save: { snapshot_id: 'id' } }],
    ['Reserve new', 'POST', '/payroll-snapshots/{{snapshot_id}}/reserve', { status: 200, body: reserve }],
    ['Consume', 'POST', '/payroll-snapshots/{{snapshot_id}}/consume', { status: 200, body: reserve }],
    ['Employee statement', 'GET', '/employees/10001/statement'],
    ['Exit review', 'POST', '/employees/10001/exit-review', { status: 200 }],
  ],
  '99 Security checks (errors are expected)': [
    ['No token', 'GET', '/plans', { auth: 'none', status: 401 }],
    ['Wrong token', 'GET', '/plans', { auth: 'wrong', status: 401 }],
    ['Create loan as maker', 'POST', '/loan-requests', { body: loan('10003', '100.00', 1, '2027-01-31'), save: { self_id: 'id' } }],
    ['Maker cannot approve own loan', 'POST', '/loan-requests/{{self_id}}/approve', { status: 403, body: ok }],
    ['Other tenant cannot see claim', 'GET', '/claims/{{claim_id}}', { status: 404, pre: ["pm.request.headers.upsert({ key: 'tenant_id', value: '9999' });"] }],
  ],
};
