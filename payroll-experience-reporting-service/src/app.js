'use strict';
const { buildApp } = require('./shared/app');

module.exports = (config) => ({
  app: buildApp({
    service: 'payroll-experience-reporting-service',
    basePath: '/api/v1/payroll-experience',
    callers: [{ name: 'bff', token: config.serviceToken, permissions: ['*'] }],
    routers: require('./routes'),
  }),
  worker: require('./workers/jobs'),
});
