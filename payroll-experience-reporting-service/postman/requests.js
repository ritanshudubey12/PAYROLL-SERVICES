'use strict';
const is = (path, value) => [`pm.test('${path} is ${value}', () => pm.expect(pm.response.json().data.${path}).to.eql('${value}'));`];
const event = (eventId, status, time) => ({ event_id: eventId, event_type: 'payment.status_changed', occurred_at: time, payload: { employee_id: '10001', payroll_run_id: '70012', status, amount: '54500.00', masked_reference: 'XXXX9012' } });
const result = (value) => ({ status: 202, test: is('result', value) });
const reportJob = (type, format, month = '2026-12') => ({ status: 202, body: { report_type: type, format, month }, save: { report_job_id: 'id' } });
const run = (runId, save) => ({ status: 202, body: { payroll_run_id: runId, template_id: '{{template_id}}' }, save });
const completed = { wait: 2000, test: is('status', 'COMPLETED') };

module.exports = {
  '00 Health': [
    ['Health', 'GET', '/health', { noContext: true }],
    ['Ready', 'GET', '/ready', { noContext: true }],
  ],
  '01 Templates': [
    ['Create template', 'POST', '/templates', { body: { name: 'Standard', title: 'Salary Slip', footer: 'System generated' }, save: { template_id: 'id' } }],
    ['List templates', 'GET', '/templates'],
    ['Add version', 'POST', '/templates/{{template_id}}/versions', { body: { title: 'Payslip', footer: 'Confidential' } }],
    ['Activate', 'POST', '/templates/{{template_id}}/activate', { status: 200 }],
  ],
  '02 Payslips': [
    ['Generate November', 'POST', '/payslip-jobs', run('70011', {})],
    ['Generate December', 'POST', '/payslip-jobs', run('70012', { job_id: 'id' })],
    ['Job completed', 'GET', '/jobs/{{job_id}}', { ...completed, save: { payslip_id: 'result.payslip_ids[0]' } }],
    ['List payslips', 'GET', '/payslips'],
    ['Payslip detail', 'GET', '/payslips/{{payslip_id}}'],
    ['Download PDF', 'GET', '/payslips/{{payslip_id}}/download', { test: ["pm.test('is a PDF', () => pm.expect(pm.response.headers.get('Content-Type')).to.include('application/pdf'));"] }],
    ['Publish', 'POST', '/payslips/{{payslip_id}}/publish', { status: 200 }],
    ['Create revision', 'POST', '/payslips/{{payslip_id}}/revisions', { status: 202, body: { template_id: '{{template_id}}', reason: 'Designation corrected' }, save: { revision_job_id: 'id' } }],
    ['Revision completed', 'GET', '/jobs/{{revision_job_id}}', completed],
    ['Publish revision', 'POST', '/payslips/{{payslip_id}}/publish', { status: 200 }],
  ],
  '03 Payment events': [
    ['Payment succeeded', 'POST', '/events', { ...result('APPLIED'), body: event('evt-1', 'SUCCEEDED', '2026-12-31T10:00:00Z') }],
    ['Duplicate event', 'POST', '/events', { ...result('DUPLICATE'), body: event('evt-1', 'SUCCEEDED', '2026-12-31T10:00:00Z') }],
    ['Out of order event', 'POST', '/events', { ...result('STALE_IGNORED'), body: event('evt-0', 'PENDING', '2026-12-31T09:00:00Z') }],
  ],
  '04 Employee self-service': [
    ['Dashboard', 'GET', '/me/dashboard'],
    ['My payslips', 'GET', '/me/payslips', { test: ["pm.test('revision 2 visible', () => pm.expect(pm.response.json().data.items[0].version_no).to.eql(2));"] }],
    ['My payslip', 'GET', '/me/payslips/{{payslip_id}}'],
    ['Salary history', 'GET', '/me/salary-history'],
    ['My documents', 'GET', '/me/documents', { save: { document_id: 'items[0].id' } }],
    ['Download my document', 'GET', '/me/documents/{{document_id}}/download'],
    ['Attendance', 'GET', '/me/attendance'],
    ['Benefits', 'GET', '/me/benefits'],
    ['Payments', 'GET', '/me/payments'],
    ['Tax declaration', 'POST', '/me/tax-declarations', { status: 202, body: { financial_year: '2026-27', declarations: [{ section: '80C', amount: '150000.00' }] } }],
    ['Reimbursement claim', 'POST', '/me/reimbursement-claims', { status: 202, body: { category_id: '1', currency: 'INR', payment_channel: 'PAYROLL', items: [{ description: 'Cab', expense_date: '2026-12-10', amount: '500.00' }] } }],
    ['Raise query', 'POST', '/me/queries', { status: 202, body: { subject: 'TDS', message: 'Please explain my TDS' } }],
  ],
  '05 Reports and analytics': [
    ['Catalog', 'GET', '/reports/catalog'],
    ['Salary register CSV', 'POST', '/report-jobs', reportJob('SALARY_REGISTER', 'CSV')],
    ['CSV job completed', 'GET', '/report-jobs/{{report_job_id}}', completed],
    ['Download CSV (formula escaped)', 'GET', '/report-jobs/{{report_job_id}}/download', { test: ["pm.test('formula is escaped', () => pm.expect(pm.response.text()).to.include(\"'=Finance\"));"] }],
    ['Department expense XLSX', 'POST', '/report-jobs', reportJob('DEPARTMENT_EXPENSE', 'XLSX')],
    ['XLSX job completed', 'GET', '/report-jobs/{{report_job_id}}', completed],
    ['Download XLSX', 'GET', '/report-jobs/{{report_job_id}}/download'],
    ['Earnings and deductions PDF', 'POST', '/report-jobs', reportJob('EARNINGS_DEDUCTIONS', 'PDF')],
    ['PDF job completed', 'GET', '/report-jobs/{{report_job_id}}', completed],
    ['Download PDF', 'GET', '/report-jobs/{{report_job_id}}/download'],
    ['Statutory CSV', 'POST', '/report-jobs', reportJob('STATUTORY', 'CSV')],
    ['Statutory completed', 'GET', '/report-jobs/{{report_job_id}}', completed],
    ['Summary', 'GET', '/analytics/summary?month=2026-12'],
    ['Variance', 'GET', '/analytics/variance?from=2026-11&to=2026-12', { test: ["pm.test('net change', () => pm.expect(pm.response.json().data.net_change).to.eql('2800.0000'));"] }],
  ],
  '06 Operations': [
    ['Report with no data', 'POST', '/report-jobs', reportJob('SALARY_REGISTER', 'CSV', '2025-01')],
    ['It fails instead of exporting empty', 'GET', '/jobs/{{report_job_id}}', { wait: 2000, test: is('status', 'FAILED') }],
    ['Retry failed job', 'POST', '/jobs/{{report_job_id}}/retry', { status: 202 }],
    ['Projection status', 'GET', '/projection-status'],
    ['Audit logs', 'GET', '/audit-logs'],
  ],
  '99 Security checks (errors are expected)': [
    ['No token', 'GET', '/payslips', { auth: 'none', status: 401 }],
    ['Wrong token', 'GET', '/payslips', { auth: 'wrong', status: 401 }],
    ['Draft payroll rejected', 'POST', '/payslip-jobs', { ...run('70099', {}), status: 422 }],
    ['Another employee cannot open my payslip', 'GET', '/me/payslips/{{payslip_id}}', { checker: true, status: 404 }],
    ['Another employee cannot download my file', 'GET', '/me/documents/{{document_id}}/download', { checker: true, status: 404 }],
    ['Other tenant cannot see payslip', 'GET', '/payslips/{{payslip_id}}', { status: 404, pre: ["pm.request.headers.upsert({ key: 'tenant_id', value: '9999' });"] }],
  ],
};
