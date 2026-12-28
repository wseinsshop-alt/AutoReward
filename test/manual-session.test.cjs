const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { manualSessionAlive, runManualBrowser } = require('../index.cjs');

const pid = process.pid;
const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
const fields = stat.slice(stat.lastIndexOf(') ') + 2).trim().split(/\s+/);
const lease = pid + ' ' + fields[19];

function alive(token, read, age = 0) {
  return manualSessionAlive(token, read, () => ({ mtimeMs: Date.now() - age }));
}

test('a live helper must renew its lease', () => {
  assert.equal(alive(lease, reader(), 240_000), true);
  assert.equal(alive(lease, reader(), 301_000), false);
});

function reader(marker = lease, proc = stat) {
  return path => {
    if (path === '/run/rust404promo-manual') return marker + '\n';
    if (path === '/proc/' + pid + '/stat') return proc;
    throw new Error('not found');
  };
}

test('manual lease requires the same PID and process start time', () => {
  assert.equal(alive(lease, reader()), true);
  assert.equal(alive(String(pid), reader()), false);
  assert.equal(alive(lease, reader('')), false);
  assert.equal(alive(lease, reader(pid + ' 0')), false);
  const changed = [...fields];
  changed[19] = String(Number(changed[19]) + 1);
  assert.equal(alive(lease, reader(lease, pid + ' (test) ' + changed.join(' '))), false);
  changed[19] = fields[19];
  changed[0] = 'Z';
  assert.equal(alive(lease, reader(lease, pid + ' (test) ' + changed.join(' '))), false);
  assert.equal(alive(lease, () => { throw new Error('missing'); }), false);
  assert.equal(alive(lease, reader(lease, 'invalid')), false);
});

test('manual browser closes when its SSH owner disappears', { timeout: 2000 }, async t => {
  // Capture the lifecycle messages in-process. On Node 22 the test runner can
  // misread interleaved stdout and the final test event on its IPC stream.
  const messages = [];
  t.mock.method(console, 'log', line => messages.push(line));
  const browser = new EventEmitter();
  let checks = 0;
  let closed = false;
  let navigated = false;
  browser.pages = () => [{ goto: async () => { navigated = true; return { ok: () => true }; } }];
  browser.close = async () => { closed = true; browser.emit('close'); };
  await runManualBrowser({ launchPersistentContext: async () => browser }, {
    owner: lease, ownerAlive: () => ++checks === 1, pollMs: 5,
  });
  assert.equal(navigated, true);
  assert.equal(closed, true);
  assert.ok(checks >= 2);
  assert.equal(messages.length, 2);
  assert.match(messages[0], /автоматические действия приостановлены/);
  assert.match(messages[1], /Возврат к автоматическому режиму/);
});
