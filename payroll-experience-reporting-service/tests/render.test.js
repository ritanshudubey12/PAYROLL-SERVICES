'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { report, safe } = require('../src/documents/render');

test('neutralises spreadsheet formulas', async () => {
  assert.equal(safe('=1+1'), "'=1+1");
  const { buffer } = await report('CSV', 't', ['name'], [{ name: '@cmd' }]);
  assert.ok(buffer.toString().includes("\"'@cmd\""));
});
