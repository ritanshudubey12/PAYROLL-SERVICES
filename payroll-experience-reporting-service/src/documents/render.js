'use strict';
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');

function pdf(draw) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    draw(doc);
    doc.end();
  });
}

const payslip = (data, template) => pdf((doc) => {
  doc.fontSize(16).text(data.organization_name).fontSize(13).text(template.title);
  doc.moveDown().fontSize(10);
  doc.text(`Employee: ${data.employee_name} (${data.employee_code})`).text(`Designation: ${data.designation}`);
  doc.text(`Period: ${data.period_start} to ${data.period_end}`).text(`Paid days: ${data.paid_days}   LOP: ${data.lop_days}`);
  for (const [heading, lines] of [['Earnings', data.earnings], ['Deductions', data.deductions]]) {
    doc.moveDown().fontSize(11).text(heading).fontSize(10);
    for (const line of lines) doc.text(`${line.name}: ${data.currency} ${line.amount}`);
  }
  doc.moveDown().text(`Gross: ${data.currency} ${data.gross}`).text(`Total deductions: ${data.currency} ${data.total_deductions}`);
  doc.fontSize(12).text(`Net pay: ${data.currency} ${data.net}`);
  if (template.footer) doc.moveDown(2).fontSize(8).text(template.footer);
});

// Text cells starting with = + - @ would run as formulas in a spreadsheet.
const safe = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

async function report(format, title, columns, rows) {
  const clean = rows.map((row) => columns.map((c) => safe(row[c])));
  if (format === 'CSV') {
    const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    return { buffer: Buffer.from([columns, ...clean].map((r) => r.map(quote).join(',')).join('\r\n')), type: 'text/csv', ext: 'csv' };
  }
  if (format === 'XLSX') {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Report');
    sheet.addRow(columns).font = { bold: true };
    sheet.addRows(clean);
    return { buffer: Buffer.from(await book.xlsx.writeBuffer()), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
  }
  const buffer = await pdf((doc) => {
    doc.fontSize(14).text(title).moveDown().fontSize(8).text(columns.join(' | '));
    for (const row of clean) doc.text(row.join(' | '));
  });
  return { buffer, type: 'application/pdf', ext: 'pdf' };
}
module.exports = { payslip, report, safe };
