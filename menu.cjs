'use strict';

const { createInterface } = require('node:readline');
const { stripVTControlCharacters } = require('node:util');
const profile = require('./menu-plan.cjs');
const service = require('./menu-service.cjs');

const states = { active: 'работает', inactive: 'остановлена', failed: 'ошибка',
  activating: 'запускается', deactivating: 'останавливается', reloading: 'обновляется' };
const starts = { enabled: 'включён', disabled: 'отключён', 'enabled-runtime': 'до перезагрузки' };

function stamp(when, zone) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: zone, dateStyle: 'short', timeStyle: 'short',
  }).format(when).replace(',', ' ·');
}

function demo() {
  const now = Date.parse('2026-12-28T01:36:00Z');
  const env = profile.example;
  return { demo: true, env, now, status: { ActiveState: 'active', UnitFileState: 'enabled' },
    eco: true, login: true, plan: profile.forecast(env, () => null, now) };
}

// Every interactive preview owns a private schedule and an empty journal.
// The production service adapter is never called, even after confirmation.
function playground() {
  let view = { ...demo(), sandbox: true };
  const events = ['Открыт пример. Реальный журнал не читается.'];
  return {
    snapshot: () => view,
    journal: () => events.slice(-20).join('\n'),
    apply(_, env) {
      view = { ...view, env, plan: profile.forecast(env, () => null, view.now) };
      const { time, zone, summary } = profile.settings(env);
      events.push('В примере выбрано ' + time + ' · ' + zone + '. ' + summary);
    },
  };
}

function screen(output) {
  const size = output.columns || Number.parseInt(process.env.COLUMNS, 10) || 76;
  const width = Math.max(22, Math.min(68, size - 4));
  const color = output.isTTY && process.env.TERM !== 'dumb' && !('NO_COLOR' in process.env);
  const paint = (value, code) => color ? '\x1b[' + code + 'm' + value + '\x1b[0m' : value;
  const accent = value => paint(value, profile.accent);
  const line = (text = '', style = String) => {
    while (text.length > width) {
      let end = text.lastIndexOf(' ', width);
      if (end < 1) end = width;
      output.write('  ' + style(text.slice(0, end)) + '\n');
      text = text.slice(end).trimStart();
    }
    output.write('  ' + style(text) + '\n');
  };
  const title = text => { line(); line(text, accent); line('─'.repeat(width), value => paint(value, '2')); };
  const warn = text => line('! ' + text, value => paint(value, '1;33'));
  function heading(env) {
    const { time, zone, summary } = profile.settings(env);
    line(time + '  ·  ' + zone, value => paint(value, '1'));
    line(summary);
  }
  function timeline(env, plan) {
    const { zone } = profile.settings(env);
    for (const [i, entry] of plan.times.entries()) {
      line((i === 0 ? '◆ ' : '· ') + stamp(entry.when, zone) + '  ' + entry.label, i ? String : accent);
    }
    line('Это план. Завершённый цикл не проверяется повторно.');
  }
  function render(view, menu) {
    const { status, env, plan } = view;
    const { zone } = profile.settings(env);
    title(profile.name + (view.demo ? '   /   ПРИМЕР' : '   /   ОБЗОР'));
    if (view.sandbox) line('Учебный режим · настройки сбросятся при выходе.', accent);
    const up = status.ActiveState === 'active';
    line((up ? '● ' : '○ ') + 'Служба ' + (states[status.ActiveState] || 'недоступна')
      + '  ·  автозапуск ' + (starts[status.UnitFileState] || 'неизвестен'), s => paint(s, up ? '1;32' : '1;33'));
    line('Профиль · ' + (view.login ? 'сохранён' : 'не найден'));
    line('Режим запуска · ' + (view.manual ? 'отметка ручного входа' : view.test ? 'тестовый'
      : view.eco ? 'экономный' : 'постоянный браузер'));
    line();
    heading(env);
    line('Сейчас · ' + stamp(view.now, zone));
    line(plan.note + (plan.last ? ' · ' + stamp(plan.last, zone) : ''));
    if (plan.times.length) {
      const first = plan.times[0];
      const label = first.label === 'окно открыто' ? 'Окно открыто с' : first.label === 'повтор' ? 'Повтор' : 'По расписанию';
      line(label + ' · ' + stamp(first.when, zone), accent);
    }
    if (view.reason) warn(view.reason);
    if (menu) {
      line('─'.repeat(width), value => paint(value, '2'));
      for (const [key, label] of [['1', 'Ближайшие проверки'], ['2', 'Изменить расписание'],
        ['3', 'Последние события'], ['4', 'Обновить обзор'], ['0', 'Выход']]) {
        line(key + '   ' + label, value => accent(value[0]) + value.slice(1));
      }
    }
    line();
  }
  return { render, heading, title, line, warn, timeline };
}

async function edit(view, ask, ui, api, now) {
  if (view.reason) return ui.warn(view.reason);
  const { time, zone, fields } = profile.settings(view.env);
  ui.title('РАСПИСАНИЕ   /   ИЗМЕНЕНИЕ');
  ui.line('Enter оставляет значение. Для отмены введите q.');
  async function field(label, value, valid, help) {
    for (;;) {
      const updated = await ask(label + ' [' + value + ']');
      if (updated === null || updated.toLowerCase() === 'q') return null;
      if (!updated) return value;
      if (valid(updated)) return updated;
      ui.warn(help);
    }
  }
  const clock = await field('Начало', time, v => /^([01]?\d|2[0-3]):[0-5]\d$/.test(v), 'Введите время от 00:00 до 23:59.');
  if (!clock) return;
  const tz = await field('Часовой пояс', zone, service.validZone, 'Укажите пояс, например Europe/Moscow.');
  if (!tz) return;
  const values = {};
  for (const [label, key, min, max] of fields) {
    const value = await field(label, view.env[key], v => /^(0|[1-9]\d{0,3})$/.test(v) && +v >= min && +v <= max,
      'Введите целое число от ' + min + ' до ' + max + '.');
    if (value === null) return;
    values[key] = value;
  }
  const date = now();
  const next = profile.change(view.env, clock.padStart(5, '0'), tz, values, date);
  if (Object.keys(view.env).every(k => next[k] === view.env[k])) return ui.line('Нет изменений.');
  ui.title('СЕЙЧАС');
  ui.heading(view.env);
  ui.title('ПОСЛЕ СОХРАНЕНИЯ');
  ui.heading(next);
  ui.timeline(next, profile.preview(next, view.plan, date));
  if (profile.notice) ui.warn(profile.notice);
  if (view.sandbox) ui.line('Изменится только пример до выхода из меню.');
  else ui.warn(view.status.ActiveState === 'active'
    ? 'Перезапустится только ' + profile.service + '. Профиль и режим сохранятся.'
    : 'Служба останется остановленной.');
  const answer = await ask('Для сохранения введите «применить»');
  if (answer !== 'применить') return ui.line('Отменено. Расписание не изменилось.');
  api.apply(view, next);
  ui.line(view.sandbox ? '✓ Пример обновлён. Служба не затронута.' : '✓ Расписание обновлено.');
}

async function main(mode, input = process.stdin, output = process.stdout, api = service, now = Date.now) {
  const ui = screen(output);
  if (mode === '--status') return ui.render(api.snapshot(), false);
  if (mode === '--menu-preview') {
    if (!input.isTTY || !output.isTTY) return ui.render(demo(), true);
    api = playground();
    now = () => api.snapshot().now;
  } else if (mode !== '--menu') throw Error('Выберите --menu, --status или --menu-preview.');
  const rl = createInterface({ input, output, crlfDelay: Infinity });
  const lines = rl[Symbol.asyncIterator]();
  async function ask(label) {
    output.write('  ' + label + ' › ');
    const { done, value } = await lines.next();
    return done ? null : value.trim();
  }
  try {
    for (;;) {
      const view = api.snapshot();
      ui.render(view, true);
      const action = await ask('Выберите пункт');
      if (action === null || ['0', 'q'].includes(action)) return;
      if (action === '4' || !action) continue;
      try {
        if (action === '1') {
          ui.title('ПЛАН   /   ' + profile.settings(view.env).zone);
          if (view.reason) ui.warn(view.reason);
          if (view.plan.times.length) ui.timeline(view.env, view.plan);
        } else if (action === '2') await edit(view, ask, ui, api, now);
        else if (action === '3') {
          ui.title('ЖУРНАЛ   /   20 ПОСЛЕДНИХ СОБЫТИЙ');
          const log = stripVTControlCharacters(api.journal()).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ' ');
          for (const text of log.trim().split('\n')) ui.line(text || 'Нет событий.');
        } else ui.warn('Выберите номер от 0 до 4.');
      } catch (error) {
        ui.warn(error.code ? 'Действие не выполнено. Проверьте права и журнал службы.' : error.message);
      }
      if (await ask('Enter · к обзору') === null) return;
    }
  } finally { rl.close(); }
}

if (require.main === module) {
  process.stdout.on('error', error => {
    if (error.code === 'EPIPE') process.exit(0);
    throw error;
  });
  main(process.argv[2]).catch(error => {
    console.error(error.code ? 'Проверьте доступ к systemd и запустите меню через sudo.' : error.message);
    process.exitCode = 1;
  });
}

module.exports = { main, demo, screen };
