'use strict';
// Starts the app against the demo data folder (created by `npm run seed`), leaving real data untouched.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const dir = path.resolve(__dirname, '..', 'demo-data');
if (!fs.existsSync(path.join(dir, 'data', 'pos.db'))) { console.error('No demo data yet. Run:  npm run seed'); process.exit(1); }
const electron = require('electron');
spawn(electron, ['.'], { cwd: path.resolve(__dirname, '..'), stdio: 'inherit', env: { ...process.env, POS_DATA_DIR: dir } })
  .on('exit', (c) => process.exit(c || 0));
