'use strict';
// Private local storage. Swap for S3/MinIO without changing callers.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const s = require('../shared/store');

const ROOT = path.join(__dirname, '../../storage');

async function save(db, ctx, { buffer, fileName, contentType }) {
  const key = `${ctx.tenant_id}/${ctx.organization_id}/${crypto.randomUUID()}`;
  await fs.mkdir(path.dirname(path.join(ROOT, key)), { recursive: true });
  await fs.writeFile(path.join(ROOT, key), buffer);
  return s.insert(db, ctx, 'document_files', {
    storage_key: key, file_name: fileName, content_type: contentType, size_bytes: buffer.length,
    checksum: crypto.createHash('sha256').update(buffer).digest('hex'),
  });
}

async function read(db, ctx, fileId) {
  const file = await s.get(db, ctx, 'document_files', fileId);
  const buffer = await fs.readFile(path.join(ROOT, file.storage_key));
  if (crypto.createHash('sha256').update(buffer).digest('hex') !== file.checksum) throw new Error(`checksum mismatch for file ${file.id}`);
  await s.insert(db, ctx, 'document_access_logs', { file_id: file.id, request_id: ctx.request_id });
  return { file: { name: file.file_name, type: file.content_type, buffer } };
}
module.exports = { save, read };
