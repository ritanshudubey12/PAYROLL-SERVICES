'use strict';
const crypto = require('crypto');
const { required } = require('../config/env');

const key = () => {
  const value = Buffer.from(required('FIELD_ENCRYPTION_KEY', 64), 'hex');
  if (value.length !== 32) throw new Error('FIELD_ENCRYPTION_KEY must be 64 hex characters');
  return value;
};
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}
function decrypt(value) {
  const [iv, tag, data] = value.split('.').map((p) => Buffer.from(p, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
module.exports = { encrypt, decrypt };
