'use strict';
const Decimal = require('decimal.js');
const { fail } = require('./errors');

const MAX_BIGINT = 9223372036854775807n;
const isId = (v) => typeof v === 'string' && /^[1-9]\d{0,18}$/.test(v) && BigInt(v) <= MAX_BIGINT;

const checks = {
  id: [isId, 'a positive BIGINT sent as a decimal string'],
  money: [(v) => typeof v === 'string' && /^\d{1,15}(\.\d{1,4})?$/.test(v) && new Decimal(v).gt(0), 'a positive decimal string'],
  date: [(v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)), 'YYYY-MM-DD'],
  string: [(v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 500, 'a non-empty string'],
  currency: [(v) => v === 'INR', 'INR'],
  int: [(v) => Number.isInteger(v) && v > 0 && v <= 600, 'an integer from 1 to 600'],
  bool: [(v) => typeof v === 'boolean', 'true or false'],
  array: [(v) => Array.isArray(v) && v.length > 0 && v.length <= 500, 'a non-empty array'],
  object: [(v) => v !== null && typeof v === 'object' && !Array.isArray(v), 'an object'],
};

// shape: { field: 'type' } — a trailing '?' marks the field optional. Unknown fields are dropped.
function validate(body, shape) {
  const out = {};
  for (const [field, spec] of Object.entries(shape)) {
    const optional = spec.endsWith('?');
    const [check, description] = checks[spec.replace('?', '')];
    const value = body ? body[field] : undefined;
    if (value === undefined || value === null) {
      if (!optional) fail(400, 'VALIDATION_ERROR', `${field} is required`);
      continue;
    }
    if (!check(value)) fail(400, 'VALIDATION_ERROR', `${field} must be ${description}`);
    out[field] = value;
  }
  return out;
}

const money = (v) => new Decimal(v).toFixed(4);
module.exports = { validate, isId, money, Decimal };
