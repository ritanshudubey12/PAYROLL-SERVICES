'use strict';
const express = require('express');
const { auth } = require('../middleware/auth');
const { errorHandler } = require('./http');
const { AppError } = require('./errors');
const { tx } = require('../database/db');

function buildApp({ service, basePath, callers, routers, publicRoutes }) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (req, res) => res.json({ success: true, data: { service, status: 'UP' } }));
  app.get('/ready', async (req, res) => {
    await tx((db) => db.query('SELECT 1'));
    res.json({ success: true, data: { service, status: 'READY' } });
  });
  if (publicRoutes) publicRoutes(app); // e.g. signed webhooks, which have their own authentication
  app.use(express.json({ limit: '1mb' }));
  app.use(basePath, auth(callers), ...routers);
  app.use((req, res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
module.exports = { buildApp };
