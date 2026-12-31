'use strict';
const { buildApp } = require('./shared/app');

module.exports = (config) => ({
  app: buildApp({
    service: 'payroll-benefits-service',
    basePath: '/api/v1/benefits',
    callers: [
      { name: 'bff', token: config.serviceToken, permissions: ['*'] },
      { name: 'payroll-core', token: process.env.PAYROLL_CORE_CALLER_TOKEN, permissions: ['benefits.snapshot.read', 'benefits.snapshot.consume'] },
    ],
    routers: require('./routes'),
  }),
});
