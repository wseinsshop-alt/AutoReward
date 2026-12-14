'use strict';
const fs = require('node:fs');
const peer = '/opt/h1reward/current/slot.cjs';

async function slot(task) {
  if (!fs.existsSync(peer)) return task();
  // flock on an inherited descriptor stays held by Node until closeSync.
  const fd = fs.openSync('/opt/reward-chromium', 'r');
  try {
    await new Promise((resolve, reject) => {
      const child = require('node:child_process').spawn('/usr/bin/flock', ['-x', '3'],
        { stdio: ['ignore', 'ignore', 'inherit', fd] });
      child.once('error', reject);
      child.once('exit', code => code === 0 ? resolve() : reject(new Error('Chromium lock failed')));
    });
    return await task();
  } finally {
    fs.closeSync(fd);
  }
}
module.exports = slot;
