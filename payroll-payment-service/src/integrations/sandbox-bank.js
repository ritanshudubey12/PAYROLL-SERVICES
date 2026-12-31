'use strict';
// Sandbox adapter only: nothing here can move money. A real provider needs a confirmed contract.
const Decimal = require('decimal.js');
const paise = (amount) => new Decimal(amount).times(100).mod(100).toNumber();

module.exports = {
  submit({ attemptNo, amount, idempotencyKey }) {
    const reference = `SBX-${idempotencyKey}`;
    if (paise(amount) === 13 && attemptNo === 1) return { reference, status: 'FAILED', reason: 'SANDBOX_REJECTED' };
    return { reference, status: 'PENDING' };
  },
  status({ amount }) {
    return paise(amount) === 99 ? 'PENDING' : 'SUCCEEDED';
  },
};
