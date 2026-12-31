'use strict';
// Calls another service with its own static Bearer token plus the verified context headers.
// If the <NAME>_SERVICE_URL variable is empty the caller's mock is used (local development only).
const { fail } = require('../shared/errors');

async function call(name, path, ctx, mock, payload) {
  const base = process.env[`${name}_SERVICE_URL`];
  if (!base) {
    if (process.env.NODE_ENV === 'production') fail(503, 'DEPENDENCY_UNAVAILABLE', `${name} service is not configured`);
    return mock();
  }
  let response;
  try {
    response = await fetch(new URL(path, base), {
      method: payload ? 'POST' : 'GET',
      body: payload && JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: `Bearer ${process.env[`${name}_SERVICE_TOKEN`]}`,
        ...(payload ? { 'Content-Type': 'application/json', 'Idempotency-Key': ctx.request_id.padEnd(8, '0') } : {}),
        tenant_id: ctx.tenant_id, organization_id: ctx.organization_id,
        user_id: ctx.user_id, software_id: ctx.software_id, request_id: ctx.request_id,
      },
    });
  } catch {
    fail(503, 'DEPENDENCY_UNAVAILABLE', `${name} service did not respond`);
  }
  if (!response.ok) fail(503, 'DEPENDENCY_UNAVAILABLE', `${name} service returned ${response.status}`);
  const body = await response.json();
  return body.data ?? body;
}
module.exports = { call };
