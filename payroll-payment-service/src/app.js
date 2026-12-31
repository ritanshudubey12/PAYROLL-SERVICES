'use strict';
const { buildApp } = require('./shared/app');
const { required } = require('./config/env');

module.exports = (config) => {
  required('FIELD_ENCRYPTION_KEY', 64);
  required('BANK_WEBHOOK_SECRET', 32);
  return {
    app: buildApp({
      service: 'payroll-payment-service',
      basePath: '/api/v1/payments',
      callers: [{ name: 'bff', token: config.serviceToken, permissions: ['*'] }],
      routers: require('./routes'),
      publicRoutes: require('./modules/webhooks/handler'),
    }),
    worker: require('./workers/payments'),
  };
};
