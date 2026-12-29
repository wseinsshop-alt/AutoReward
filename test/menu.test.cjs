'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Readable, PassThrough } = require('node:stream');
const profile = require('../menu-plan.cjs');
const service = require('../menu-service.cjs');
const { main } = require('../menu.cjs');

const unit = profile.service + '.service';
const file = '/etc/systemd/system/' + unit;
const time = Date.parse('2026-12-28T10:00:00Z');
const lines = Object.entries(profile.example).map(([k, v]) => k + '=' + v);
const source = ['[Service]', 'User=' + profile.service, 'Environment=KEEP=original',
  ...lines.map(value => 'Environment=' + value), 'Restart=always', ''].join('\n');

function view(status = {}, files = {}) {
  const values = { [file]: source, ...files };
  return service.snapshot(time, {
    inspect: () => ({ ActiveState: 'active', UnitFileState: 'enabled', FragmentPath: file,
      NeedDaemonReload: 'no', Environment: lines.join(' '), ...status }),
    exists: path => path in values,
    read: path => values[path] ?? null,
  });
}

const next = profile.change(profile.example, '17:59', 'Europe/Moscow', {}, time);

test('status, navigation, refresh and journal are read-only', async () => {
  const calls = [];
  let text = '';
  const output = { write: msg => { text += msg; } };
  const api = { snapshot: () => view(), journal: () => 'ok\x1b[2J\rtest', apply: () => calls.push('edit') };
  await main('--status', Readable.from([]), output, api);
  assert.match(text, /Служба работает/);
  assert.doesNotMatch(text, /Введите|Выберите|KEEP/);
  await main('--menu', Readable.from(['1\n\n3\n\n4\n0\n']), output, api);
  assert.match(text, /ПЛАН/);
  assert.match(text, /ok test/);
  assert.doesNotMatch(text, /\x1b|\r/);
  assert.deepEqual(calls, []);
});

test('compact preview uses no service or terminal control codes', async () => {
  let text = '';
  await main('--menu-preview', Readable.from([]), { columns: 28, write: msg => { text += msg; } }, {});
  assert.match(text, /ПРИМЕР/);
  assert.match(text, /Изменить расписание/);
  assert.ok(text.split('\n').every(line => line.length <= 28));
  assert.doesNotMatch(text, /\x1b/);
});

async function session(input) {
  let text = '';
  const changes = [];
  const output = { write: msg => { text += msg; } };
  const api = { snapshot: () => view(), apply: (original, updated) => changes.push(updated) };
  await main('--menu', Readable.from([input]), output, api, () => time);
  return { text, changes };
}

const blank = '\n'.repeat(profile.settings(profile.example).fields.length);
test('enter, EOF, cancel, q and generic yes cannot apply a change', async () => {
  for (const input of ['2\nq\n', '2\n\n\n' + blank + 'применить\n',
    '2\n17:59\n\n' + blank, '2\n17:59\n\n' + blank + 'да\n']) {
    assert.deepEqual((await session(input)).changes, []);
  }
});

test('validated input, exact confirmation and schedule-only edits', async () => {
  const { text, changes } = await session('2\n25:61\n17:59\n../bad\n\n-1\n' + blank + 'применить\n\n0\n');
  assert.match(text, /Введите время/);
  assert.match(text, /Укажите пояс/);
  assert.match(text, /Введите целое число/);
  assert.match(text, /ПОСЛЕ СОХРАНЕНИЯ/);
  assert.deepEqual(changes, [next]);
  const result = service.patchUnit(source, changes[0]);
  assert.match(result, /Environment=KEEP=original/);
  assert.match(result, /Restart=always/);
  assert.deepEqual(service.parseUnit(result), next);
  assert.throws(() => service.patchUnit(source, { ...next, [Object.keys(next)[0]]: '00\nBAD=x' }));
  assert.throws(() => service.parseUnit(source + 'Environment=' + lines[0]));
  assert.throws(() => service.parseUnit(null));
});

test('no change during login, external edits, conflicts or an active window', () => {
  const before = view();
  for (const current of [view({}, { ['/run/' + profile.service + '-manual']: '123' }),
    view({ NeedDaemonReload: 'yes' }), view({ Environment: '' }), view({ ActiveState: 'failed' }),
    view({ ActiveState: 'inactive' }), view({ DropInPaths: '/other.conf' }),
    { ...before, source: source + '# changed' }, { ...before, plan: { busy: true } }]) {
    const calls = [];
    assert.throws(() => service.apply(before, next, { snapshot: () => current, locked: fn => fn(),
      commit: () => calls.push(1) }));
    assert.equal(calls.length, 0);
  }
});

test('stale or invalid state files cannot trigger recovery from the menu', () => {
  const current = view({}, { ['/var/lib/' + profile.service + '/last-attempt.txt']: '{broken' });
  assert.ok(current.reason);
  assert.deepEqual(current.plan.times, []);
});

test('failed restart restores the original unit before attempting recovery', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'menu-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, unit);
  fs.writeFileSync(target, source);
  const updated = service.patchUnit(source, next);
  const calls = [];
  assert.throws(() => service.commitUnit(target, source, updated, true, (cmd, ...args) => {
    calls.push(cmd);
    if (cmd === 'try-restart') {
      assert.deepEqual(args, [unit]);
      assert.equal(service.readSmall(target), updated);
      throw Error('mock');
    }
    if (cmd === 'restart') assert.equal(service.readSmall(target), source);
  }), /восстановлено/);
  assert.equal(service.readSmall(target), source);
  assert.deepEqual(calls, ['daemon-reload', 'try-restart', 'daemon-reload', 'restart', 'is-active']);
  assert.deepEqual(fs.readdirSync(dir), [unit]);
});

test('inactive services stay inactive and state symlinks are refused', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'menu-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, unit);
  fs.writeFileSync(target, source);
  const calls = [];
  const before = view({ ActiveState: 'inactive' });
  service.apply(before, next, { snapshot: () => before, locked: fn => fn(),
    commit: (path, old, updated, active) => {
      assert.equal(path, file);
      service.commitUnit(target, old, updated, active, cmd => calls.push(cmd));
    } });
  assert.deepEqual(calls, ['daemon-reload']);
  assert.deepEqual(service.parseUnit(service.readSmall(target)), next);
  fs.symlinkSync(target, target + '.link');
  assert.throws(() => service.readSmall(target + '.link'));
});

test('midnight slots and markers agree with the running planner', () => {
  const env = profile.change(profile.example, '23:58', 'Etc/UTC', {}, time);
  const midnight = Date.parse('2026-12-29T00:00:01Z');
  const current = profile.forecast(env, () => null, midnight);
  assert.equal(current.times[0].when.toISOString(), '2026-12-29T00:00:00.000Z');
  assert.equal(current.busy, true);
  const used = profile.forecast(env, file => file === 'last-attempt.txt' ? '2026-12-28\n' : null, midnight);
  assert.equal(used.times[0].when.toISOString(), '2026-12-29T23:58:00.000Z');
  const changed = profile.change(env, '23:59', 'Etc/UTC', {}, time);
  assert.equal(profile.preview(changed, used, time).times[0].when.toISOString(), '2026-12-29T23:59:00.000Z');
});

test('deferred windows use the original state without changing the file', () => {
  const extra = JSON.stringify({ key: 'Europe/Moscow/05:00/10/2', date: '2026-12-28',
    start: Date.parse('2026-12-28T02:01:00Z'), due: time + 600000 });
  const read = file => file === 'next-check.json' ? extra : null;
  assert.equal(profile.forecast(profile.example, read, time).times[0].when.getTime(), time + 600000);
  assert.equal(profile.forecast(profile.example, read, time, { follow: false }).deferred, false);
  assert.ok(view({ Environment: lines.join(' ') + ' PROMO_TEST_MODE=1' }).reason);
});

test('interactive preview edits only its own example, with a private journal and clock', async () => {
  const calls = [];
  const real = new Proxy({}, { get: (_, property) => { calls.push(property); throw Error('real service'); } });
  async function run(keys) {
    const input = Readable.from([keys]);
    const output = new PassThrough();
    let result = '';
    input.isTTY = output.isTTY = true;
    output.on('data', data => { result += data; });
    await main('--menu-preview', input, output, real, () => { throw Error('real clock'); });
    return result;
  }
  const answer = await run('2\n07:30\n\n' + blank + 'применить\n\n1\n\n3\n\n4\n0\n');
  assert.match(answer, /Пример обновлён/);
  assert.match(answer, /В примере выбрано 07:30/);
  assert.match(answer, /ПЛАН/);
  assert.doesNotMatch(answer, /Перезапустится/);
  const reopened = await run('3\n\n0\n');
  assert.match(reopened, /Учебный режим/);
  assert.doesNotMatch(reopened, /В примере выбрано|07:30/);
  assert.deepEqual(calls, []);
});
