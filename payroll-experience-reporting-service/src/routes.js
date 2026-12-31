'use strict';
module.exports = ['templates', 'payslips', 'ess', 'reports', 'operations'].map((name) => require(`./modules/${name}/routes`).router);
