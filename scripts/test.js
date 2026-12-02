'use strict';
// Runs the headless test-suite (database, pricing, sales, auth, backup) with plain Node.
const { spawnSync } = require('child_process');
const r = spawnSync(process.execPath, ['--test', 'tests/services.test.js'], { stdio: 'inherit', cwd: __dirname + '/..' });
process.exit(r.status == null ? 1 : r.status);
