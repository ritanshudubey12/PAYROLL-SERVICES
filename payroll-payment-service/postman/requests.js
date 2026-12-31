'use strict';
const batch = (sourceId) => ({ source_type: 'PAYROLL_RUN', source_id: sourceId, funding_account_id: '{{funding_id}}' });
const step = (name, id, action, extra = {}) => [name, 'POST', `/batches/{{${id}}}/${action}`, { status: action === 'execute' ? 202 : 200, ...extra }];
const status = (path, expected) => [`pm.test('${path} is ${expected}', () => pm.expect(pm.response.json().data.${path}).to.eql('${expected}'));`];
const entry = (reference, amount) => ({ reference, direction: 'DEBIT', value_date: '{{today}}', amount, currency: 'INR' });

// Signs the webhook exactly as a provider would.
const sign = (eventId) => [
  `const body = JSON.stringify({ event_id: ${eventId}, provider_reference: pm.environment.get('pending_reference'), status: 'SUCCEEDED' });`,
  "const ts = String(Math.floor(Date.now() / 1000));",
  "pm.environment.set('webhook_body', body);",
  "pm.environment.set('webhook_ts', ts);",
  "pm.environment.set('webhook_signature', CryptoJS.HmacSHA256(`${ts}.${body}`, pm.environment.get('webhook_secret')).toString());",
];
const webhook = (name, expected, result, pre) => [name, 'POST', '/webhooks/sandbox', {
  noContext: true, auth: 'none', status: expected, body: '{{webhook_body}}', pre,
  headers: { 'x-timestamp': '{{webhook_ts}}', 'x-signature': '{{webhook_signature}}' },
  test: result ? status('result', result) : [],
}];

module.exports = {
  '00 Health': [
    ['Health', 'GET', '/health', { noContext: true }],
    ['Ready', 'GET', '/ready', { noContext: true }],
  ],
  '01 Banking setup': [
    ['Create sandbox provider', 'POST', '/provider-configs', { body: { provider: 'sandbox', mode: 'SANDBOX' }, save: { provider_id: 'id' } }],
    ['List providers', 'GET', '/provider-configs'],
    ['Create funding account', 'POST', '/funding-accounts', { body: { provider_id: '{{provider_id}}', label: 'Salary account', account_number: '001122334455', available_balance: '1000000.00', currency: 'INR' }, save: { funding_id: 'id' } }],
    ['List funding accounts', 'GET', '/funding-accounts'],
  ],
  '02 Successful batch': [
    ['Create batch', 'POST', '/batches', { body: batch('80001'), save: { batch_id: 'id', instruction_id: 'items[0].id' } }],
    ['List batches', 'GET', '/batches'],
    step('Validate', 'batch_id', 'validate'),
    step('Approve (checker)', 'batch_id', 'approve', { checker: true }),
    step('Execute', 'batch_id', 'execute'),
    ['Batch completed', 'GET', '/batches/{{batch_id}}', { wait: 2500, test: status('status', 'COMPLETED') }],
    ['Instruction detail', 'GET', '/instructions/{{instruction_id}}', { test: status('status', 'SUCCEEDED') }],
    ['Attempt history', 'GET', '/instructions/{{instruction_id}}/attempts', { save: { paid_reference: 'items[0].provider_reference' } }],
    ['Create bank file', 'POST', '/bank-files', { body: { batch_id: '{{batch_id}}' }, save: { file_id: 'id' } }],
    ['Download bank file', 'GET', '/bank-files/{{file_id}}'],
  ],
  '03 Failure and retry': [
    ['Create batch', 'POST', '/batches', { body: batch('80003'), save: { batch2_id: 'id', failed_id: 'items[1].id' } }],
    step('Validate', 'batch2_id', 'validate'),
    step('Approve (checker)', 'batch2_id', 'approve', { checker: true }),
    step('Execute', 'batch2_id', 'execute'),
    ['Second item failed', 'GET', '/instructions/{{failed_id}}', { wait: 2000, test: status('status', 'FAILED') }],
    ['Retry failed item', 'POST', '/instructions/{{failed_id}}/retry', { status: 202 }],
    ['Retry succeeded', 'GET', '/instructions/{{failed_id}}', { wait: 2500, test: status('status', 'SUCCEEDED') }],
  ],
  '04 Pending payment and webhook': [
    ['Create batch', 'POST', '/batches', { body: batch('80009'), save: { batch3_id: 'id', pending_id: 'items[1].id' } }],
    step('Validate', 'batch3_id', 'validate'),
    step('Approve (checker)', 'batch3_id', 'approve', { checker: true }),
    step('Execute', 'batch3_id', 'execute'),
    ['Still pending', 'GET', '/instructions/{{pending_id}}', { wait: 2000, test: status('status', 'PENDING') }],
    ['Attempt reference', 'GET', '/instructions/{{pending_id}}/attempts', { save: { pending_reference: 'items[0].provider_reference' } }],
    webhook('Signed webhook', 200, 'APPLIED', sign("'evt-' + Date.now()").concat("pm.environment.set('first_body', body);")),
    webhook('Replayed webhook is ignored', 200, 'DUPLICATE', [
      "const ts = String(Math.floor(Date.now() / 1000));",
      "pm.environment.set('webhook_ts', ts);",
      "pm.environment.set('webhook_signature', CryptoJS.HmacSHA256(`${ts}.${pm.environment.get('webhook_body')}`, pm.environment.get('webhook_secret')).toString());",
    ]),
    ['Paid after webhook', 'GET', '/instructions/{{pending_id}}', { test: status('status', 'SUCCEEDED') }],
  ],
  '05 Cancel': [
    ['Create batch', 'POST', '/batches', { body: batch('80005'), save: { batch4_id: 'id' } }],
    step('Cancel', 'batch4_id', 'cancel'),
  ],
  '06 Reconciliation': [
    ['Import statement', 'POST', '/statements/imports', { status: 202, pre: ["pm.environment.set('today', new Date().toISOString().slice(0, 10));"], body: { funding_account_id: '{{funding_id}}', entries: [entry('{{paid_reference}}', '35000.00'), entry('UNKNOWN-{{$guid}}', '10.00')] } }],
    ['Open period', 'POST', '/reconciliations', { body: { funding_account_id: '{{funding_id}}', period_start: '{{today}}', period_end: '{{today}}' }, save: { period_id: 'id' } }],
    ['Run matching', 'POST', '/reconciliations/{{period_id}}/match', { status: 200, test: ["pm.test('1 matched, 1 exception', () => pm.expect(pm.response.json().data).to.eql({ matched: 1, exceptions: 1 }));"] }],
    ['List exceptions', 'GET', '/reconciliations/{{period_id}}/exceptions', { save: { exception_id: 'items[0].id' } }],
    ['Propose resolution', 'POST', '/exceptions/{{exception_id}}/resolve', { status: 200, body: { resolution: 'CARRY_FORWARD', note: 'Bank charge under review' } }],
    ['Approve resolution (checker)', 'POST', '/exceptions/{{exception_id}}/approve', { status: 200, checker: true }],
    ['Close period', 'POST', '/reconciliations/{{period_id}}/close', { status: 200, checker: true }],
  ],
  '99 Security checks (errors are expected)': [
    ['No token', 'GET', '/batches', { auth: 'none', status: 401 }],
    ['Wrong token', 'GET', '/batches', { auth: 'wrong', status: 401 }],
    ['Duplicate source rejected', 'POST', '/batches', { status: 409, body: batch('80001') }],
    ['Create batch as maker', 'POST', '/batches', { body: batch('80007'), save: { own_id: 'id' } }],
    step('Validate', 'own_id', 'validate'),
    step('Maker cannot approve own batch', 'own_id', 'approve', { status: 403 }),
    ['Paid item cannot be retried', 'POST', '/instructions/{{instruction_id}}/retry', { status: 409 }],
    webhook('Bad webhook signature', 401, null, ["pm.environment.set('webhook_signature', '00');"]),
    ['Other tenant cannot see batch', 'GET', '/batches/{{batch_id}}', { status: 404, pre: ["pm.request.headers.upsert({ key: 'tenant_id', value: '9999' });"] }],
  ],
};
