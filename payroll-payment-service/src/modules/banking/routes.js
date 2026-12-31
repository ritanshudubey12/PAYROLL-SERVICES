'use strict';
const crypto = require('crypto');
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const { encrypt, decrypt } = require('../../shared/crypto');

const r = createRouter();
const CONFIG = 'payments.config.manage';

r.post('/provider-configs', { permission: CONFIG, status: 201, idempotent: true }, ({ db, ctx, body }) => {
  const data = validate(body, { provider: 'string', mode: 'string' });
  if (data.mode !== 'SANDBOX') fail(422, 'LIVE_DISABLED', 'Live payments are disabled');
  return s.insert(db, ctx, 'provider_configs', data);
});
r.get('/provider-configs', { permission: CONFIG }, ({ db, ctx, query }) => s.list(db, ctx, 'provider_configs', query));

r.post('/funding-accounts', { permission: CONFIG, status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const data = validate(body, { provider_id: 'id', label: 'string', account_number: 'string', available_balance: 'money', currency: 'currency' });
  await s.get(db, ctx, 'provider_configs', data.provider_id);
  const { account_number, ...rest } = data;
  return s.insert(db, ctx, 'funding_accounts', { ...rest, available_balance: money(data.available_balance), masked_account: `XXXX${account_number.slice(-4)}` });
});
r.get('/funding-accounts', { permission: CONFIG }, ({ db, ctx, query }) => s.list(db, ctx, 'funding_accounts', query));

// Spreadsheet formula injection guard for CSV cells.
const cell = (v) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;

r.post('/bank-files', { permission: 'payments.file.manage', status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const { batch_id } = validate(body, { batch_id: 'id' });
  const batch = await s.get(db, ctx, 'payment_batches', batch_id);
  if (['DRAFT', 'VALIDATED', 'CANCELLED'].includes(batch.status)) fail(409, 'STATE_CONFLICT', 'Only approved batches can be exported');
  const rows = [['instruction_id', 'beneficiary', 'account_number', 'ifsc', 'amount', 'currency']];
  for (const i of await s.find(db, ctx, 'payment_instructions', { batch_id })) {
    const b = JSON.parse(decrypt((await s.get(db, ctx, 'beneficiary_snapshots', i.beneficiary_id)).encrypted_details));
    rows.push([i.id, b.name, b.account_number, b.ifsc, i.amount, i.currency]);
  }
  const csv = rows.map((row) => row.map(cell).join(',')).join('\r\n');
  const file = await s.insert(db, ctx, 'bank_file_exports', { batch_id, encrypted_content: encrypt(csv), checksum: crypto.createHash('sha256').update(csv).digest('hex'), row_count: rows.length - 1 });
  await s.record(db, ctx, 'bankfile.create', 'bank_file_exports', file.id);
  const { encrypted_content, ...safe } = file;
  return { ...safe, note: 'An exported file is not evidence of payment' };
});
r.get('/bank-files/:id', { permission: 'payments.file.manage' }, async ({ db, ctx, params }) => {
  const file = await s.get(db, ctx, 'bank_file_exports', params.id);
  await s.record(db, ctx, 'bankfile.download', 'bank_file_exports', file.id);
  return { file: { name: `bank-file-${file.id}.csv`, type: 'text/csv', buffer: Buffer.from(decrypt(file.encrypted_content)) } };
});

module.exports = r;
