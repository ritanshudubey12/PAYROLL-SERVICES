'use strict';
// Generates postman/collection.json and openapi.yaml from postman/requests.js and the registered routes.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const service = require('./service.config');
const folders = require('../postman/requests');

const script = (listen, lines) => ({ listen, script: { type: 'text/javascript', exec: lines } });

function item([name, method, url, o = {}]) {
  const expected = o.status || (method === 'POST' ? 201 : 200);
  const header = o.noContext ? [] : [
    ...['tenant_id', 'organization_id', 'software_id'].map((k) => ({ key: k, value: `{{${k}}}` })),
    { key: 'user_id', value: o.checker ? '{{checker_user_id}}' : '{{user_id}}' },
    { key: 'request_id', value: '{{$guid}}' },
  ];
  if (method !== 'GET' && !o.noContext) header.push({ key: 'Idempotency-Key', value: '{{$guid}}' });
  if (o.body !== undefined) header.push({ key: 'Content-Type', value: 'application/json' });
  for (const [key, value] of Object.entries(o.headers || {})) header.push({ key, value });
  const tests = [`pm.test('status ${expected}', () => pm.response.to.have.status(${expected}));`];
  for (const [variable, pathInData] of Object.entries(o.save || {})) {
    tests.push(`pm.environment.set('${variable}', String(pm.response.json().data.${pathInData}));`);
  }
  tests.push(...(o.test || []));
  const full = url.startsWith('/health') || url.startsWith('/ready') ? url : service.basePath + url;
  const request = { method, header, url: `{{base_url}}${full}` };
  if (o.body !== undefined) request.body = { mode: 'raw', raw: typeof o.body === 'string' ? o.body : JSON.stringify(o.body, null, 2), options: { raw: { language: 'json' } } };
  if (o.auth === 'none') request.auth = { type: 'noauth' };
  if (o.auth === 'wrong') request.auth = { type: 'bearer', bearer: [{ key: 'token', value: 'wrong-token', type: 'string' }] };
  if (o.auth && o.auth.variable) request.auth = { type: 'bearer', bearer: [{ key: 'token', value: `{{${o.auth.variable}}}`, type: 'string' }] };
  const event = [script('test', tests)];
  const pre = [...(o.wait ? [`setTimeout(() => {}, ${o.wait});`] : []), ...(o.pre || [])];
  if (pre.length) event.unshift(script('prerequest', pre));
  return { name: `${name} [${expected}]`, request, event };
}

const collection = {
  info: { name: service.name, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{static_token}}', type: 'string' }] },
  item: Object.entries(folders).map(([name, requests]) => ({ name, item: requests.map(item) })),
};
fs.writeFileSync(path.join(root, 'postman/collection.json'), JSON.stringify(collection, null, 2));

require('../src/routes');
const { registry } = require('../src/shared/http');
const paths = {};
for (const r of registry) {
  const p = service.basePath + r.path.replace(/:(\w+)/g, '{$1}');
  const parameters = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
  parameters.push(...['tenant_id', 'organization_id', 'user_id', 'software_id', 'request_id'].map((h) => ({ $ref: `#/components/parameters/${h}` })));
  if (r.idempotent) parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } });
  (paths[p] ||= {})[r.method] = {
    summary: `${r.method.toUpperCase()} ${r.path}`,
    ...(r.permission ? { 'x-permission': r.permission } : {}),
    parameters,
    ...(r.method === 'get' ? {} : { requestBody: { content: { 'application/json': { schema: { type: 'object' } } } } }),
    responses: { [r.status || 200]: { description: 'Success' }, 400: { description: 'Invalid input' }, 401: { description: 'Invalid token' }, 403: { description: 'Forbidden' } },
  };
}
const header = (name) => ({ name, in: 'header', required: true, schema: { type: 'string' } });
// JSON is valid YAML.
fs.writeFileSync(path.join(root, 'openapi.yaml'), JSON.stringify({
  openapi: '3.1.0',
  info: { title: service.name, version: '1.0.0' },
  security: [{ staticBearer: [] }],
  components: {
    securitySchemes: { staticBearer: { type: 'http', scheme: 'bearer' } },
    parameters: Object.fromEntries(['tenant_id', 'organization_id', 'user_id', 'software_id', 'request_id'].map((h) => [h, header(h)])),
  },
  paths,
}, null, 2));
console.log(`collection.json and openapi.yaml written (${registry.length} routes)`);
