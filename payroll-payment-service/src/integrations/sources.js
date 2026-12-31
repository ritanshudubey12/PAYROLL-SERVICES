'use strict';
const { call } = require('./upstream');

// SS-02 locked payable results. Mock amounts drive the sandbox scenarios:
// source_id ending in 3 -> second line fails once; ending in 9 -> second line stays pending.
function lockedSource(ctx, sourceType, sourceId) {
  return call('PAYROLL_CORE', `/api/v1/payroll/sources/${sourceType}/${sourceId}`, ctx, () => {
    const second = sourceId.endsWith('3') ? '25000.13' : sourceId.endsWith('9') ? '25000.99' : '25000.00';
    return {
      status: 'LOCKED', version: '1', currency: 'INR',
      lines: [
        { line_id: `${sourceId}1`, employee_id: '10001', amount: '35000.00' },
        { line_id: `${sourceId}2`, employee_id: '10002', amount: second },
      ],
    };
  });
}

// SS-01 verified bank destination.
function beneficiary(ctx, employeeId) {
  return call('WORKFORCE', `/api/v1/workforce/employees/${employeeId}/bank-account`, ctx, () => ({
    verified: true, version: '1', account_number: `50100${employeeId.padStart(9, '0')}`, ifsc: 'HDFC0000001', name: `Employee ${employeeId}`,
  }));
}
module.exports = { lockedSource, beneficiary };
