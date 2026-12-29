'use strict';

const { createSchedule } = require('./schedule.cjs');
const { withFollowUp } = require('./followup.cjs');

const name = 'AutoReward';
const service = 'rust404promo';
const peer = '/opt/h1reward/current/slot.cjs';
const accent = '38;5;215';
const example = {
  PROMO_HOUR: '05', PROMO_MINUTE: '00', PROMO_TIME_ZONE: 'Europe/Moscow',
  PROMO_WINDOW_MINUTES: '10', PROMO_INTERVAL_MINUTES: '2',
};

function settings(env) {
  const plan = createSchedule(env);
  return {
    time: plan.time, zone: plan.timeZone,
    summary: 'Окно ' + plan.duration + ' мин. · шаг ' + plan.interval + ' мин.',
    fields: [
      ['Окно в минутах', 'PROMO_WINDOW_MINUTES', 1, 120],
      ['Шаг в минутах', 'PROMO_INTERVAL_MINUTES', 1, 120],
    ],
  };
}

function change(env, time, zone, values) {
  const [PROMO_HOUR, PROMO_MINUTE] = time.split(':');
  const next = { ...env, PROMO_HOUR, PROMO_MINUTE, PROMO_TIME_ZONE: zone, ...values };
  createSchedule(next);
  return next;
}

// Use the actual planner even at midnight, during DST and for a deferred window.
// A damaged marker must never be repaired or consumed by the status screen.
function forecast(env, read, now, options = {}) {
  const marker = read('last-attempt.txt');
  const date = marker?.trim();
  if (marker != null && marker !== '\n' && (!/^\d{4}-\d{2}-\d{2}$/.test(date)
      || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
    throw Error('Некорректная отметка попытки. Проверьте журнал.');
  }
  const base = createSchedule(env);
  const saved = options.follow === false ? null : read('next-check.json');
  const plan = saved == null ? base : withFollowUp(base, 'next-check.json', () => saved);
  const note = date ? 'Отметка попытки · ' + date : 'Записанных попыток нет';
  const times = [];
  const start = Math.floor(now / 60000) * 60000;
  for (let i = 0; i < 5 * 1440 && times.length < 5; i++) {
    const when = new Date(start + i * 60000);
    const slot = plan.checkSlot(when);
    if (slot === null || plan.currentWindow(when) === date) continue;
    times.push({ when, label: slot >= plan.duration ? 'по времени магазина' : 'по плану' });
  }
  // An old deferred window is keyed to the exact settings. Warn before invalidating it.
  const deferred = times.some(entry => entry.label === 'по времени магазина');
  const busy = Boolean(plan.currentWindow(new Date(now)) || plan.currentWindow(new Date(now + 120000))
    || times[0]?.when.getTime() <= now + 120000);
  return { times, note, busy, deferred, marker };
}

function preview(env, plan, now) {
  return forecast(env, file => file === 'last-attempt.txt' ? plan.marker : null, now);
}

const notice = 'Записанные попытки сохранятся. Новое расписание учитывает дату попытки.';
module.exports = { preview, notice, name, service, peer, accent, example, settings, change, forecast };
