'use strict';
const crypto = require('crypto');
const express = require('express');
const { tx } = require('../database/db');
const { AppError, fail } = require('./errors');
const { requirePermission } = require('../middleware/auth');

const registry = []; // used to generate openapi.yaml

/*
 * Every handler runs in one database transaction.
 * opts: { permission, status, idempotent }
 * handler({ db, ctx, body, params, query, req }) returns data, or { file: { name, type, buffer } }.
 */
function createRouter() {
  const router = express.Router();
  const route = (method, path, opts, handler) => {
    registry.push({ method, path, ...opts });
    router[method](path, async (req, res) => {
      const { ctx } = req;
      requirePermission(ctx, opts.permission);
      const key = req.headers['idempotency-key'];
      if (opts.idempotent && !/^[\w.:-]{8,200}$/.test(key || '')) {
        fail(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Header Idempotency-Key (8-200 characters) is required');
      }
      const result = await tx(async (db) => {
        let scope;
        if (opts.idempotent) {
          scope = [ctx.tenant_id, ctx.organization_id, ctx.caller, `${method} ${req.baseUrl}${req.path}`, key];
          const hash = crypto.createHash('sha256').update(JSON.stringify(req.body || {})).digest('hex');
          const claimed = await db.query(
            `INSERT INTO idempotency_keys (tenant_id,organization_id,caller,operation,idem_key,request_hash)
             VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [...scope, hash]);
          if (!claimed.rowCount) {
            const prior = (await db.query(
              `SELECT * FROM idempotency_keys WHERE tenant_id=$1 AND organization_id=$2 AND caller=$3
               AND operation=$4 AND idem_key=$5`, scope)).rows[0];
            if (prior.request_hash !== hash) fail(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was used with a different request');
            return { replay: prior };
          }
        }
        const data = await handler({ db, ctx, body: req.body || {}, params: req.params, query: req.query, req });
        const status = opts.status || 200;
        if (opts.idempotent) {
          await db.query(
            `UPDATE idempotency_keys SET response_status=$6, response_body=$7 WHERE tenant_id=$1 AND organization_id=$2
             AND caller=$3 AND operation=$4 AND idem_key=$5`, [...scope, status, JSON.stringify(data)]);
        }
        return { data, status };
      });

      if (result.replay) {
        res.set('Idempotent-Replay', 'true');
        return res.status(result.replay.response_status).json({ success: true, data: result.replay.response_body, meta: { request_id: ctx.request_id } });
      }
      if (result.data && result.data.file) {
        const { name, type, buffer } = result.data.file;
        return res.status(200).type(type).attachment(name).set('Cache-Control', 'no-store').send(buffer);
      }
      return res.status(result.status).json({ success: true, data: result.data, meta: { request_id: ctx.request_id } });
    });
  };
  return {
    router,
    get: (p, o, h) => route('get', p, o, h),
    post: (p, o, h) => route('post', p, o, h),
    patch: (p, o, h) => route('patch', p, o, h),
  };
}

function errorHandler(error, req, res, next) { // eslint-disable-line no-unused-vars
  let { status, code, message } = error;
  if (!(error instanceof AppError)) {
    if (error.code === '23505') [status, code, message] = [409, 'DUPLICATE', 'A record with the same business key already exists'];
    else if (error.type === 'entity.parse.failed') [status, code, message] = [400, 'MALFORMED_JSON', 'Request body is not valid JSON'];
    else if (error.type === 'entity.too.large') [status, code, message] = [413, 'PAYLOAD_TOO_LARGE', 'Request body is too large'];
    // PostgreSQL class 22 is bad input data, for example a NUL character in a string
    else if (/^22/.test(error.code || '')) [status, code, message] = [400, 'VALIDATION_ERROR', 'Request contains a value that cannot be stored'];
    else if (error.status >= 400 && error.status < 500) [status, code] = [error.status, 'BAD_REQUEST'];
    else {
      console.error(`[${req.ctx?.request_id || '-'}]`, error.message);
      [status, code, message] = [500, 'INTERNAL_ERROR', 'Unexpected error'];
    }
  }
  res.status(status).json({ success: false, error: { code, message, request_id: req.ctx?.request_id || req.headers.request_id || null } });
}

module.exports = { createRouter, errorHandler, registry };
