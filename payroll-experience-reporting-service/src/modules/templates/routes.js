'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate } = require('../../shared/validate');

const r = createRouter();
const MANAGE = 'experience.template.manage';

async function addVersion(db, ctx, template, body) {
  const data = validate(body, { title: 'string', footer: 'string?' });
  const version_no = (await s.find(db, ctx, 'template_versions', { template_id: template.id })).length + 1;
  return s.insert(db, ctx, 'template_versions', { template_id: template.id, version_no, ...data });
}

r.post('/templates', { permission: MANAGE, status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const template = await s.insert(db, ctx, 'document_templates', { ...validate(body, { name: 'string' }), status: 'DRAFT' });
  await addVersion(db, ctx, template, body);
  return template;
});
r.get('/templates', { permission: MANAGE }, ({ db, ctx, query }) => s.list(db, ctx, 'document_templates', query));
r.post('/templates/:id/versions', { permission: MANAGE, status: 201, idempotent: true }, async ({ db, ctx, body, params }) =>
  addVersion(db, ctx, await s.get(db, ctx, 'document_templates', params.id, { lock: true }), body));
r.post('/templates/:id/activate', { permission: MANAGE, idempotent: true }, async ({ db, ctx, params }) => {
  const template = await s.get(db, ctx, 'document_templates', params.id, { lock: true });
  await s.record(db, ctx, 'template.activate', 'document_templates', template.id);
  return s.update(db, ctx, 'document_templates', template.id, { status: 'ACTIVE' });
});
module.exports = r;
