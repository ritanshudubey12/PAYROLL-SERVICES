'use strict';
module.exports = ['banking', 'batches', 'instructions', 'reconciliation'].map((name) => require(`./modules/${name}/routes`).router);
