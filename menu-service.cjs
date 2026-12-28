'use strict';

const fs = require('node:fs');
const { dirname } = require('node:path');
const { execFileSync } = require('node:child_process');
const profile = require('./menu-plan.cjs');
const { service, example } = profile;
const unit = service + '.service';
const file = '/etc/systemd/system/' + unit;
const data = '/var/lib/' + service;
const keys = Object.keys(example);
const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 };

function readSmall(path) {
  // The unprivileged service owns its state. Refuse devices, FIFOs and symlinks.
  let fd;
  try {
    fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile()) throw Error('Ожидался обычный файл.');
    const buf = Buffer.alloc(65537);
    let size = 0;
    while (size < buf.length) {
      const count = fs.readSync(fd, buf, size, buf.length - size);
      if (!count) break;
      size += count;
    }
    if (size === buf.length) throw Error('Слишком большой файл.');
    return buf.toString('utf8', 0, size);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function validZone(zone) {
  if (!/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone) || /^(posix\/|right\/|localtime$|posixrules$)/.test(zone)) return false;
  try {
    if (!fs.statSync('/usr/share/zoneinfo/' + zone).isFile()) return false;
    new Intl.DateTimeFormat('ru', { timeZone: zone });
    return true;
  } catch { return false; }
}

function parseUnit(source) {
  if (!source) throw Error('Служба не установлена. Для примера выберите --menu-preview.');
  const env = {};
  for (const key of keys) {
    const matches = [...source.matchAll(new RegExp('^Environment=' + key + '=(.*)$', 'gm'))];
    if (matches.length !== 1 || !/^[a-zA-Z0-9_+/-]+$/.test(matches[0][1])) {
      throw Error('Нестандартная настройка ' + key + '. Изменения заблокированы.');
    }
    env[key] = matches[0][1];
  }
  const { time, zone, fields } = profile.settings(env);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !validZone(zone)
    || fields.some(([, key, min, max]) => !/^\d+$/.test(env[key]) || +env[key] < min || +env[key] > max)) {
    throw Error('Проверьте параметры расписания службы.');
  }
  return env;
}

function patchUnit(source, next) {
  let result = source;
  for (const key of keys) {
    if (!/^[a-zA-Z0-9_+/-]+$/.test(next[key])) throw Error('Некорректное значение ' + key);
    result = result.replace(new RegExp('^Environment=' + key + '=.*$', 'm'), 'Environment=' + key + '=' + next[key]);
  }
  parseUnit(result);
  return result;
}

function inspect() {
  const output = execFileSync('/usr/bin/systemctl', ['show', unit,
    '-p', 'ActiveState,UnitFileState,Environment,NeedDaemonReload,FragmentPath,DropInPaths,EnvironmentFiles'], options);
  return Object.fromEntries(output.trim().split('\n').map(line => {
    const i = line.indexOf('=');
    return [line.slice(0, i), line.slice(i + 1)];
  }));
}

function snapshot(now = Date.now(), io = {}) {
  const read = io.read ?? readSmall;
  const exists = io.exists ?? fs.existsSync;
  const source = read(file);
  const env = parseUnit(source);
  const status = (io.inspect ?? inspect)();
  const actual = (status.Environment || '').split(/\s+/);
  const test = actual.includes('PROMO_TEST_MODE=1') || exists('/run/systemd/system/' + unit + '.d/90-test.conf');
  const manual = exists('/run/' + service + '-manual');
  const login = exists(data + '/browser-profile/Default/Preferences');
  const paired = exists(profile.peer) && login && !exists(data + '/login.enabled');
  const eco = !test && (exists(data + '/eco.enabled') || paired);
  const reason = manual ? 'Есть отметка ручного входа. Сначала завершите сеанс.'
    : test ? 'Действует временный тестовый режим.'
    : !['active', 'inactive'].includes(status.ActiveState) ? 'Сначала проверьте состояние службы.'
    : status.FragmentPath !== file || status.DropInPaths || status.EnvironmentFiles
      || status.NeedDaemonReload !== 'no' || !keys.every(k => actual.includes(k + '=' + env[k]))
      ? 'Настройки systemd отличаются от файла службы. Доступен только просмотр.' : '';
  let plan;
  try {
    plan = profile.forecast(env, name => read(data + '/' + name), now,
      { follow: !actual.includes('PROMO_FOLLOW_NEXT=0') });
  } catch {
    plan = { note: 'Не удалось прочитать состояние. Проверьте журнал и права.', times: [], invalid: true };
  }
  return { source, env, status, eco, manual, test, login, plan, now,
    reason: reason || (plan.invalid ? plan.note : '') };
}

function journal() {
  return execFileSync('/usr/bin/journalctl', ['-u', unit, '-n', '20', '--no-pager', '-o', 'short-iso'], options);
}

// Acquire the same locks as the installer and VNC helper only after confirmation.
// An open menu never prevents a login, scheduled check or automatic update.
function locked(action) {
  const opened = [];
  try {
    for (const name of [service + '-login', service + '-install', 'reward-install']) {
      const fd = fs.openSync('/run/' + name + '.lock', 'a', 0o600);
      opened.push(fd);
      try {
        execFileSync('/usr/bin/flock', ['-xn', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd] });
      } catch { throw Error('Идёт установка или вход. Повторите позже.'); }
    }
    return action();
  } finally {
    for (const fd of opened) fs.closeSync(fd);
  }
}

function systemctl(...args) {
  execFileSync('/usr/bin/systemctl', args, { ...options, timeout: 150000 });
}

// Both files live on the same filesystem as the unit. No partial content is
// visible to systemd, including if the disk fills while preparing the change.
function commitUnit(target, before, after, active, ctl = systemctl) {
  const stage = fs.mkdtempSync(dirname(target) + '/.' + service + '-');
  const previous = stage + '/previous';
  const proposed = stage + '/proposed';
  let keep = false;
  try {
    const mode = fs.statSync(target).mode & 0o777;
    fs.writeFileSync(previous, before, { mode, flush: true });
    fs.writeFileSync(proposed, after, { mode, flush: true });
    fs.chmodSync(previous, mode);
    fs.chmodSync(proposed, mode);
    if (readSmall(target) !== before) throw Error('Файл изменился. Обновите меню.');
    fs.renameSync(proposed, target);
    let restarting = false;
    try {
      ctl('daemon-reload');
      if (active) {
        restarting = true;
        ctl('try-restart', unit);
        ctl('is-active', '--quiet', unit);
      }
    } catch {
      try {
        fs.renameSync(previous, target);
        ctl('daemon-reload');
        if (restarting) {
          ctl('restart', unit);
          ctl('is-active', '--quiet', unit);
        }
      } catch {
        keep = fs.existsSync(previous);
        throw Error('Проверьте восстановление ' + unit + (keep ? '. Копия файла ' + previous : ' и журнал службы.'));
      }
      throw Error('Не удалось применить изменения. Прежнее расписание восстановлено.');
    }
  } finally {
    if (!keep) fs.rmSync(stage, { recursive: true, force: true });
  }
}

function apply(before, next, io = {}) {
  return (io.locked ?? locked)(() => {
    const current = (io.snapshot ?? snapshot)();
    if (current.reason) throw Error(current.reason);
    if (current.source !== before.source || current.status.ActiveState !== before.status.ActiveState) {
      throw Error('Служба или её настройки изменились. Обновите меню.');
    }
    const proposed = patchUnit(current.source, next);
    if (proposed === current.source) return;
    const active = current.status.ActiveState === 'active';
    const preview = profile.forecast(next, () => null, current.now);
    if (active && (current.plan.busy || preview.busy)) {
      throw Error('Окно проверки открыто или скоро начнётся. Повторите после него.');
    }
    if (current.plan.deferred) throw Error('Дождитесь отложенного окна по времени магазина.');
    (io.commit ?? commitUnit)(file, current.source, proposed, active);
  });
}

module.exports = { snapshot, validZone, parseUnit, patchUnit, journal, apply, commitUnit, readSmall };
