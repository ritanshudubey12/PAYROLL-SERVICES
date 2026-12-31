'use strict';
const { call } = require('./upstream');
const { fail } = require('../shared/errors');

// SS-01 eligibility. Mock: every employee is active.
async function requireActiveEmployee(ctx, employeeId) {
  const employee = await call('WORKFORCE', `/api/v1/workforce/employees/${employeeId}`, ctx, () => ({ id: employeeId, status: 'ACTIVE' }));
  if (employee.status !== 'ACTIVE') fail(422, 'EMPLOYEE_NOT_ELIGIBLE', 'Employee is not active');
  return employee;
}
module.exports = { requireActiveEmployee };
