module.exports = {
  name: 'SS-04 Benefits & Reimbursement Service',
  basePath: '/api/v1/benefits',
  port: 4004, dbPort: 54004, dbName: 'payroll_benefits',
  generated: ['STATIC_BEARER_TOKEN', 'PAYROLL_CORE_CALLER_TOKEN'],
  postmanSecrets: { payroll_core_token: 'PAYROLL_CORE_CALLER_TOKEN' },
};
