'use strict';
// Scoped SQL helpers. Table and column names come only from code, never from request input.
const { fail } = require('./errors');
const { isId } = require('./validate');

async function insert(db, ctx, table, data) {
  const row = { tenant_id: ctx.tenant_id, organization_id: ctx.organization_id, created_by: ctx.user_id, ...data };
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`;
  return (await db.query(sql, keys.map((k) => row[k]))).rows[0];
}

function where(ctx, filters) {
  const values = [ctx.tenant_id, ctx.organization_id];
  let sql = 'tenant_id=$1 AND organization_id=$2';
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined) continue;
    values.push(value);
    sql += ` AND ${key}=$${values.length}`;
  }
  return { sql, values };
}

async function find(db, ctx, table, filters = {}, { lock = false, order = 'id' } = {}) {
  const w = where(ctx, filters);
  const sql = `SELECT * FROM ${table} WHERE ${w.sql} ORDER BY ${order}${lock ? ' FOR UPDATE' : ''}`;
  return (await db.query(sql, w.values)).rows;
}

async function get(db, ctx, table, id, { lock = false } = {}) {
  if (!isId(id)) fail(404, 'NOT_FOUND', 'Resource not found');
  const [row] = await find(db, ctx, table, { id }, { lock });
  if (!row) fail(404, 'NOT_FOUND', 'Resource not found');
  return row;
}

// Cursor pagination: ?limit=20&cursor=<last id>
async function list(db, ctx, table, query = {}, filters = {}) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const w = where(ctx, filters);
  if (query.cursor !== undefined) {
    if (!isId(query.cursor)) fail(400, 'VALIDATION_ERROR', 'cursor is invalid');
    w.values.push(query.cursor);
    w.sql += ` AND id<$${w.values.length}`;
  }
  const rows = (await db.query(`SELECT * FROM ${table} WHERE ${w.sql} ORDER BY id DESC LIMIT ${limit + 1}`, w.values)).rows;
  const items = rows.slice(0, limit);
  return { items, next_cursor: rows.length > limit ? items[items.length - 1].id : null };
}

async function update(db, ctx, table, id, data) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  const sets = keys.map((k, i) => `${k}=$${i + 4}`).concat('version=version+1', 'updated_at=now()');
  const sql = `UPDATE ${table} SET ${sets.join(',')} WHERE tenant_id=$1 AND organization_id=$2 AND id=$3 RETURNING *`;
  const result = await db.query(sql, [ctx.tenant_id, ctx.organization_id, id, ...keys.map((k) => data[k])]);
  if (!result.rowCount) fail(404, 'NOT_FOUND', 'Resource not found');
  return result.rows[0];
}

// Audit trail and transactional outbox live in the same transaction as the state change.
async function record(db, ctx, action, entity, entityId, eventType, payload = {}) {
  await insert(db, ctx, 'audit_logs', { action, entity, entity_id: entityId, request_id: ctx.request_id });
  if (eventType) {
    await insert(db, ctx, 'outbox_events', {
      event_type: eventType, aggregate_id: entityId, request_id: ctx.request_id, payload: JSON.stringify(payload),
    });
  }
}

function expectState(row, ...states) {
  if (!states.includes(row.status)) fail(409, 'STATE_CONFLICT', `Not allowed while status is ${row.status}`);
}

// Maker-checker: the person who created a record can never approve it.
function checker(ctx, row) {
  if (String(row.created_by) === ctx.user_id) fail(403, 'SELF_APPROVAL', 'Maker cannot approve or reject their own record');
}

module.exports = { insert, find, get, list, update, record, expectState, checker };
