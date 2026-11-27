'use strict';
module.exports = {
  prefix: 'zovoCfwview',
  triesKey: 'zovoCfwview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditWorker', title: 'Audit Cloudflare Worker config', command: 'zovoCfwview.auditWorker' },
    { id: 'diffWrangler', title: 'Compare two Wrangler configs', command: 'zovoCfwview.diffWrangler' },
    { id: 'exportBindingsDoc', title: 'Export bindings, routes and crons', command: 'zovoCfwview.exportBindingsDoc' },
  ],
};
