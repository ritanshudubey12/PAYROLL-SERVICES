'use strict';
const crypto = require('crypto');
const express = require('express');
const { tx } = require('../../database/db');
const s = require('../../shared/store');
const { settle } = require('../../shared/ledger');
const { fail } = require('../../shared/errors');

// Providers authenticate with an HMAC over "<timestamp>.<raw body>". Tenant scope comes from our own records.
module.exports = (app) => {
  app.post('/api/v1/payments/webhooks/:provider', express.raw({ type: '*/*', limit: '100kb' }), async (req, res) => {
    const timestamp = req.headers['x-timestamp'] || '';
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const expected = crypto.createHmac('sha256', process.env.BANK_WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest();
    const given = Buffer.from(String(req.headers['x-signature'] || ''), 'hex');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) fail(401, 'INVALID_SIGNATURE', 'Webhook signature is invalid');
    if (!/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) fail(401, 'STALE_WEBHOOK', 'Webhook timestamp is outside the allowed window');
    let event;
    try { event = JSON.parse(raw); } catch { fail(400, 'MALFORMED_JSON', 'Body is not valid JSON'); }
    if (!event.event_id || !['SUCCEEDED', 'FAILED'].includes(event.status)) fail(400, 'VALIDATION_ERROR', 'event_id and status are required');

    const outcome = await tx(async (db) => {
      const first = await db.query('INSERT INTO webhook_receipts (provider,event_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.params.provider, String(event.event_id)]);
      if (!first.rowCount) return 'DUPLICATE';
      const attempt = (await db.query('SELECT * FROM payment_attempts WHERE provider_reference=$1', [String(event.provider_reference)])).rows[0];
      if (!attempt) fail(404, 'NOT_FOUND', 'Unknown provider reference');
      const ctx = { tenant_id: attempt.tenant_id, organization_id: attempt.organization_id, user_id: attempt.created_by, request_id: `webhook-${event.event_id}`.slice(0, 100) };
      const instruction = await s.get(db, ctx, 'payment_instructions', attempt.instruction_id, { lock: true });
      const latest = (await s.find(db, ctx, 'payment_attempts', { instruction_id: instruction.id })).at(-1);
      if (latest.id !== attempt.id) return 'IGNORED_OLD_ATTEMPT';
      const before = instruction.status;
      const after = await settle(db, ctx, instruction, event.status, 'provider webhook');
      return after.status === before ? 'IGNORED_OUT_OF_ORDER' : 'APPLIED';
    });
    res.json({ success: true, data: { result: outcome } });
  });
};
