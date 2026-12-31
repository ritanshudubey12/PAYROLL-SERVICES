module.exports = {
  name: 'SS-05 Payroll Payment & Reconciliation Service',
  basePath: '/api/v1/payments',
  port: 4005, dbPort: 54005, dbName: 'payroll_payment',
  generated: ['STATIC_BEARER_TOKEN', 'FIELD_ENCRYPTION_KEY', 'BANK_WEBHOOK_SECRET'],
  postmanSecrets: { webhook_secret: 'BANK_WEBHOOK_SECRET' },
};
