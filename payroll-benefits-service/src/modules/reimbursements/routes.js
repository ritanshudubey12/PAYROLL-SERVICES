'use strict';
const { createRouter } = require('../../shared/http');
const s = require('../../shared/store');
const { validate, money, Decimal } = require('../../shared/validate');
const { fail } = require('../../shared/errors');
const { requireActiveEmployee } = require('../../integrations/workforce');

const r = createRouter();
const SUBMIT = 'benefits.claim.submit';
const APPROVE = 'benefits.claim.approve';

r.post('/expense-categories', { permission: 'benefits.policy.manage', status: 201, idempotent: true }, ({ db, ctx, body }) =>
  s.insert(db, ctx, 'expense_categories', validate(body, { code: 'string', name: 'string', per_claim_limit: 'money', receipt_required: 'bool', taxable: 'bool' })));
r.get('/expense-categories', {}, ({ db, ctx, query }) => s.list(db, ctx, 'expense_categories', query));

r.post('/claims', { permission: SUBMIT, status: 201, idempotent: true }, async ({ db, ctx, body }) => {
  const { items: rawItems, ...data } = validate(body, { category_id: 'id', employee_id: 'id', currency: 'currency', payment_channel: 'string', items: 'array' });
  if (!['PAYROLL', 'SEPARATE'].includes(data.payment_channel)) fail(400, 'VALIDATION_ERROR', 'payment_channel must be PAYROLL or SEPARATE');
  const items = rawItems.map((i) => validate(i, { description: 'string', expense_date: 'date', amount: 'money' }));
  const category = await s.get(db, ctx, 'expense_categories', data.category_id);
  await requireActiveEmployee(ctx, data.employee_id);
  const total = items.reduce((sum, i) => sum.plus(i.amount), new Decimal(0));
  if (total.gt(category.per_claim_limit)) fail(422, 'LIMIT_EXCEEDED', 'Claim is above the category limit');
  const today = new Date().toISOString().slice(0, 10);
  if (items.some((i) => i.expense_date > today)) fail(422, 'INVALID_CLAIM_DATE', 'Expense date cannot be in the future');
  const claim = await s.insert(db, ctx, 'reimbursement_claims', { ...data, amount: money(total), status: 'DRAFT' });
  for (const item of items) await s.insert(db, ctx, 'reimbursement_items', { claim_id: claim.id, ...item });
  return claim;
});
r.get('/claims', {}, ({ db, ctx, query }) => s.list(db, ctx, 'reimbursement_claims', query));
r.get('/claims/:id', {}, async ({ db, ctx, params }) => {
  const claim = await s.get(db, ctx, 'reimbursement_claims', params.id);
  const child = (table) => s.find(db, ctx, table, { claim_id: claim.id });
  return { ...claim, items: await child('reimbursement_items'), receipts: await child('claim_receipts'), approvals: await child('claim_approvals') };
});

// Registers receipt metadata. File bytes go to private storage through a separate signed upload.
r.post('/claims/:id/receipts', { permission: SUBMIT, status: 201, idempotent: true }, async ({ db, ctx, body, params }) => {
  const claim = await s.get(db, ctx, 'reimbursement_claims', params.id, { lock: true });
  s.expectState(claim, 'DRAFT');
  const data = validate(body, { file_name: 'string', content_type: 'string', checksum: 'string', size_bytes: 'string' });
  if (!['application/pdf', 'image/png', 'image/jpeg'].includes(data.content_type)) fail(422, 'UNSUPPORTED_FILE', 'Only PDF, PNG or JPEG');
  if (!/^[a-f0-9]{64}$/.test(data.checksum)) fail(400, 'VALIDATION_ERROR', 'checksum must be a SHA-256 hex string');
  if (!/^\d+$/.test(data.size_bytes) || Number(data.size_bytes) > 5 * 1024 * 1024) fail(422, 'FILE_TOO_LARGE', 'Maximum size is 5 MB');
  return s.insert(db, ctx, 'claim_receipts', {
    claim_id: claim.id, file_name: data.file_name, content_type: data.content_type, checksum: data.checksum,
    storage_key: `receipts/${ctx.tenant_id}/${ctx.organization_id}/${data.checksum}`,
  });
});

r.post('/claims/:id/submit', { permission: SUBMIT, idempotent: true }, async ({ db, ctx, params }) => {
  const claim = await s.get(db, ctx, 'reimbursement_claims', params.id, { lock: true });
  s.expectState(claim, 'DRAFT');
  const category = await s.get(db, ctx, 'expense_categories', claim.category_id);
  if (category.receipt_required && !(await s.find(db, ctx, 'claim_receipts', { claim_id: claim.id })).length) {
    fail(422, 'RECEIPT_REQUIRED', 'Add a receipt before submitting');
  }
  await s.record(db, ctx, 'claim.submit', 'reimbursement_claims', claim.id);
  return s.update(db, ctx, 'reimbursement_claims', claim.id, { status: 'SUBMITTED' });
});

for (const [action, status] of [['approve', 'APPROVED'], ['reject', 'REJECTED']]) {
  r.post(`/claims/:id/${action}`, { permission: APPROVE, idempotent: true }, async ({ db, ctx, body, params }) => {
    const claim = await s.get(db, ctx, 'reimbursement_claims', params.id, { lock: true });
    s.expectState(claim, 'SUBMITTED', 'UNDER_REVIEW');
    s.checker(ctx, claim);
    const data = validate(body, { approved_amount: 'money?', reason: 'string' });
    const approved = action === 'approve' ? money(data.approved_amount || claim.amount) : null;
    if (approved && new Decimal(approved).gt(claim.amount)) fail(422, 'LIMIT_EXCEEDED', 'Approved amount cannot exceed requested amount');
    await s.insert(db, ctx, 'claim_approvals', { claim_id: claim.id, decision: status, amount: approved, reason: data.reason });
    const event = action === 'approve' ? 'benefits.claim.approved' : undefined;
    await s.record(db, ctx, `claim.${action}`, 'reimbursement_claims', claim.id, event, { claim_id: claim.id, channel: claim.payment_channel });
    return s.update(db, ctx, 'reimbursement_claims', claim.id, { status, approved_amount: approved });
  });
}

r.post('/claims/:id/cancel', { permission: SUBMIT, idempotent: true }, async ({ db, ctx, params }) => {
  const claim = await s.get(db, ctx, 'reimbursement_claims', params.id, { lock: true });
  s.expectState(claim, 'DRAFT', 'SUBMITTED');
  await s.record(db, ctx, 'claim.cancel', 'reimbursement_claims', claim.id);
  return s.update(db, ctx, 'reimbursement_claims', claim.id, { status: 'CANCELLED' });
});

module.exports = r;
