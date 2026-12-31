'use strict';
const crypto = require('crypto');
const { fail } = require('../shared/errors');
const { isId } = require('../shared/validate');

const digest = (v) => crypto.createHash('sha256').update(v).digest();
const CONTEXT = ['tenant_id', 'organization_id', 'user_id', 'software_id'];

// callers: [{ name, token, permissions: ['*'] | ['benefits.snapshot.read', ...] }]
function auth(callers) {
  return (req, res, next) => {
    const counts = {};
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const key = req.rawHeaders[i].toLowerCase();
      counts[key] = (counts[key] || 0) + 1;
    }
    for (const key of ['authorization', 'request_id', ...CONTEXT]) {
      if (counts[key] > 1) fail(400, 'DUPLICATE_HEADER', `Header ${key} was sent more than once`);
    }

    const match = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
    const presented = match && digest(match[1]);
    const caller = presented && callers.find((c) => c.token && crypto.timingSafeEqual(presented, digest(c.token)));
    if (!caller) fail(401, 'UNAUTHENTICATED', 'Missing or invalid Bearer token');

    const ctx = { caller: caller.name, permissions: caller.permissions };
    for (const header of CONTEXT) {
      if (!isId(req.headers[header])) fail(400, 'INVALID_CONTEXT', `Header ${header} must be a positive BIGINT`);
      ctx[header] = req.headers[header];
    }
    if (!/^[\w.:-]{1,100}$/.test(req.headers.request_id || '')) fail(400, 'INVALID_CONTEXT', 'Header request_id is required');
    ctx.request_id = req.headers.request_id;
    req.ctx = ctx;
    next();
  };
}

function requirePermission(ctx, permission) {
  // Default deny: a limited caller only reaches routes that name one of its permissions.
  if (!ctx.permissions.includes('*') && !ctx.permissions.includes(permission)) {
    fail(403, 'FORBIDDEN', `Caller ${ctx.caller} lacks permission ${permission}`);
  }
}

module.exports = { auth, requirePermission };
