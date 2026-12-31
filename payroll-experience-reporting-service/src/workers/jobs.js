'use strict';
const { tx } = require('../database/db');
const s = require('../shared/store');
const storage = require('../documents/storage');
const render = require('../documents/render');
const reports = require('../modules/reports/definitions');
const { poller } = require('../shared/poller');

async function generatePayslips(db, ctx, job) {
  const { source, template_version_id, payslip_id, reason } = job.payload;
  const template = await s.get(db, ctx, 'template_versions', template_version_id);
  const ids = [];
  for (const result of source.results) {
    const snapshot = {
      ...result, organization_name: source.organization_name, currency: source.currency,
      period_start: source.period_start, period_end: source.period_end, source_revision: source.revision,
    };
    let [payslip] = await s.find(db, ctx, 'payslips', { payroll_result_id: result.payroll_result_id }, { lock: true });
    if (payslip_id && payslip?.id !== payslip_id) continue;
    if (payslip && !payslip_id) { ids.push(payslip.id); continue; } // already generated
    payslip ||= await s.insert(db, ctx, 'payslips', {
      employee_id: result.employee_id, payroll_result_id: result.payroll_result_id, payroll_run_id: job.payload.payroll_run_id,
      period_start: source.period_start, period_end: source.period_end, currency: source.currency, status: 'DRAFT',
    });
    const versionNo = (await s.find(db, ctx, 'payslip_versions', { payslip_id: payslip.id })).length + 1;
    const file = await storage.save(db, ctx, {
      buffer: await render.payslip(snapshot, template), contentType: 'application/pdf',
      fileName: `payslip-${snapshot.period_start.slice(0, 7)}-${result.employee_code}-v${versionNo}.pdf`,
    });
    await s.insert(db, ctx, 'payslip_versions', { payslip_id: payslip.id, version_no: versionNo, template_version_id, snapshot: JSON.stringify(snapshot), file_id: file.id, reason });
    ids.push(payslip.id);
  }
  return { payslip_ids: ids };
}

async function generateReport(db, ctx, job) {
  const { report_type, format, month } = job.payload;
  const { title, columns, rows } = await reports.build(db, ctx, report_type, month);
  if (!rows.length) throw new Error('NO_DATA: required source data is missing for this period');
  const output = await render.report(format, `${title} ${month}`, columns, rows);
  const file = await storage.save(db, ctx, { buffer: output.buffer, contentType: output.type, fileName: `${report_type.toLowerCase()}-${month}.${output.ext}` });
  await s.record(db, ctx, 'report.complete', 'jobs', job.id, 'report.completed', { job_id: job.id });
  return { file_id: file.id, rows: rows.length };
}

async function run() {
  await tx(async (db) => {
    const { rows: [job] } = await db.query("SELECT * FROM jobs WHERE status='QUEUED' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED");
    if (!job) return;
    const ctx = { tenant_id: job.tenant_id, organization_id: job.organization_id, user_id: job.created_by, request_id: `job-${job.id}` };
    await db.query('SAVEPOINT job');
    try {
      const result = await (job.job_type === 'PAYSLIP' ? generatePayslips : generateReport)(db, ctx, job);
      await s.update(db, ctx, 'jobs', job.id, { status: 'COMPLETED', result: JSON.stringify(result), error: null });
    } catch (error) {
      await db.query('ROLLBACK TO SAVEPOINT job');
      await s.update(db, ctx, 'jobs', job.id, { status: 'FAILED', error: error.message.slice(0, 300) });
    }
  });
}
module.exports = () => poller(run, 250);
