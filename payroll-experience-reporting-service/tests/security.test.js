'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { auth, requirePermission } = require('../src/middleware/auth');
const { validate, isId } = require('../src/shared/validate');

const token = 't'.repeat(64);
const middleware = auth([{ name: 'bff', token, permissions: ['*'] }]);
const context = { tenant_id: '1001', organization_id: '2001', user_id: '3001', software_id: '4001', request_id: 'req-1' };
const request = (headers) => ({ headers, rawHeaders: Object.entries(headers).flat() });
const run = (req) => middleware(req, {}, () => {});

test('accepts a valid token and context', () => {
  const req = request({ ...context, authorization: `Bearer ${token}` });
  run(req);
  assert.equal(req.ctx.tenant_id, '1001');
});
test('rejects a missing or wrong token', () => {
  assert.throws(() => run(request(context)), { status: 401 });
  assert.throws(() => run(request({ ...context, authorization: 'Bearer nope' })), { status: 401 });
});
test('rejects duplicate identity headers', () => {
  const req = request({ ...context, authorization: `Bearer ${token}` });
  req.rawHeaders.push('tenant_id', '9999');
  assert.throws(() => run(req), { status: 400 });
});
test('answers bad input with a 4xx, not a 500', () => {
  const { errorHandler } = require('../src/shared/http');
  const statusFor = (error) => {
    let status;
    errorHandler(error, { headers: {} }, { status: (code) => { status = code; return { json() {} }; } });
    return status;
  };
  assert.equal(statusFor({ type: 'entity.too.large', status: 413 }), 413);
  assert.equal(statusFor({ code: '22021' }), 400);
  assert.equal(statusFor({ code: '22P05' }), 400);
});
test('rejects callers without the permission', () => {
  assert.throws(() => requirePermission({ caller: 'x', permissions: ['a'] }, 'b'), { status: 403 });
  assert.throws(() => requirePermission({ caller: 'x', permissions: ['a'] }, undefined), { status: 403 });
  requirePermission({ caller: 'bff', permissions: ['*'] }, undefined);
});
test('keeps BIGINT ids above the JS safe integer as strings', () => {
  assert.ok(isId('9223372036854775807'));
  assert.ok(!isId('9223372036854775808'));
  assert.equal(validate({ a: '9007199254740993' }, { a: 'id' }).a, '9007199254740993');
});
test('rejects money sent as a JSON number', () => {
  assert.throws(() => validate({ a: 10.5 }, { a: 'money' }), { status: 400 });
});
