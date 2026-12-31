'use strict';
module.exports = ['benefits', 'loans', 'advances', 'reimbursements', 'payroll-sync', 'statements']
  .map((name) => require(`./modules/${name}/routes`).router);
