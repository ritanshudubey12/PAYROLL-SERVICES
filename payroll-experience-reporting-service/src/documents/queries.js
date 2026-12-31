'use strict';
const { money, Decimal } = require('../shared/validate');

// One row per payslip for a month (YYYY-MM): the newest version of each result.
async function monthRows(db, ctx, month) {
  const { rows } = await db.query(
    `SELECT DISTINCT ON (p.id) p.id AS payslip_id, p.employee_id, v.snapshot FROM payslips p
     JOIN payslip_versions v ON v.payslip_id=p.id AND v.tenant_id=p.tenant_id AND v.organization_id=p.organization_id
     WHERE p.tenant_id=$1 AND p.organization_id=$2 AND to_char(p.period_start,'YYYY-MM')=$3
     ORDER BY p.id, v.version_no DESC`, [ctx.tenant_id, ctx.organization_id, month]);
  return rows.map((r) => r.snapshot);
}
const sum = (rows, key) => money(rows.reduce((total, r) => total.plus(r[key]), new Decimal(0)));
const totals = (rows) => ({ employees: rows.length, gross: sum(rows, 'gross'), total_deductions: sum(rows, 'total_deductions'), net: sum(rows, 'net') });
module.exports = { monthRows, totals, sum };
