const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { loadLastAttempt } = require('../index.cjs');
const { createSchedule } = require('../schedule.cjs');

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'promo-state-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, 'last-attempt.txt');
}

test('first run, explicit rollback and valid leap day are not corruption', async t => {
  const file = await fixture(t);
  assert.equal(await loadLastAttempt({}, file), '');
  await fs.writeFile(file, '\n');
  assert.equal(await loadLastAttempt({}, file), '');
  await fs.writeFile(file, '2024-02-29\n');
  assert.equal(await loadLastAttempt({}, file), '2024-02-29');
  await assert.rejects(loadLastAttempt({}, path.dirname(file)), { code: 'EISDIR' });
});

test('damaged marker protects the start date of a window spanning midnight', async t => {
  const plan = createSchedule({ PROMO_HOUR: '23', PROMO_MINUTE: '58' });
  const schedule = { currentWindow: () => plan.currentWindow(new Date('2026-03-01T00:01:00+03:00')) };
  for (const raw of ['', '2026-02-29', '2026-13-01', 'bad']) {
    const file = await fixture(t);
    await fs.writeFile(file, raw);
    assert.equal(await loadLastAttempt(schedule, file), '2026-02-28');
    assert.equal(await loadLastAttempt(schedule, file), '2026-02-28');
    const copies = (await fs.readdir(path.dirname(file))).filter(name => name.includes('.corrupt-'));
    assert.equal(copies.length, 1);
    assert.equal(await fs.readFile(path.join(path.dirname(file), copies[0]), 'utf8'), raw);
  }
});

test('damage outside a window does not consume the next attempt', async t => {
  const file = await fixture(t);
  await fs.writeFile(file, 'bad');
  assert.equal(await loadLastAttempt({ currentWindow: () => null }, file), '');
  assert.equal(await loadLastAttempt({ currentWindow: () => '2026-06-02' }, file), '');
});
