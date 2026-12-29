'use strict';
const fs = require('node:fs');

// The storefront rounds the next eligibility time down to a Moscow minute.
// Wait one full minute, including if the last redemption was at :59.
function nextMinute(text) {
  const match = /^Следующая активация с (\d{2})\.(\d{2})\.(\d{4}),? ([01]\d|2[0-3]):([0-5]\d) МСК$/iu
    .exec(text.trim().replace(/\s+/gu, ' '));
  if (!match) return null;
  const [, day, month, year, hour, minute] = match;
  const stamp = year + '-' + month + '-' + day + 'T' + hour + ':' + minute;
  const time = Date.parse(stamp + ':00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 16) !== stamp) return null;
  return time - 3 * 3600000 + 60000;
}

function withFollowUp(plan, file = 'next-check.json', read = fs.readFileSync) {
  if (plan.testMode || process.env.PROMO_FOLLOW_NEXT === '0') return plan;
  const key = [plan.timeZone, plan.time, plan.duration, plan.interval].join('/');
  let extra;
  try {
    const saved = JSON.parse(read(file, 'utf8'));
    if (saved?.key === key && valid(saved)) extra = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Не удалось прочитать время повтора. Использую обычное расписание.');
  }
  // An extra window belongs to the original day, even across midnight.
  function valid(item) {
    return Number.isSafeInteger(item.start) && Number.isSafeInteger(item.due)
      && item.start > 0 && item.start < 8640000000000000
      && plan.currentWindow(new Date(item.start)) === item.date
      && item.due > item.start && item.due - item.start < 24 * 3600000;
  }
  function offset(date) {
    if (!extra) return null;
    const minute = Math.floor((date.getTime() - extra.due) / 60000);
    if (minute < 0 || minute >= plan.duration || plan.cycleDate(date) !== extra.date) return null;
    return minute;
  }
  return {
    ...plan,
    defer(text, date, now = new Date()) {
      if (plan.currentWindow(now) !== date || extra?.date === date) return;
      const due = nextMinute(text);
      if (!due || due <= now.getTime() || plan.cycleDate(new Date(due)) !== date) return;
      // Do not change the normal cadence if a regular check will cover this time.
      for (let i = 0; i < plan.duration; i++) {
        const d = new Date(due + i * 60000);
        if (plan.currentWindow(d) !== date) break;
        if (plan.checkSlot(d) !== null) return;
      }
      const item = { key, date, start: now.getTime(), due };
      if (!valid(item)) return;
      extra = item;
      fs.writeFileSync(file + '.tmp', JSON.stringify(item), { mode: 0o600, flush: true });
      fs.renameSync(file + '.tmp', file);
      const time = new Intl.DateTimeFormat('ru-RU', { timeZone: plan.timeZone,
        dateStyle: 'short', timeStyle: 'short' }).format(due);
      console.log('Следующая проверка по времени магазина: ' + time + ' (' + plan.timeZone + ').');
    },
    currentWindow(date = new Date()) {
      return plan.currentWindow(date) ?? (offset(date) === null ? null : extra.date);
    },
    checkSlot(date = new Date()) {
      const elapsed = offset(date);
      return elapsed !== null && elapsed % plan.interval === 0
        ? plan.duration + elapsed : plan.checkSlot(date);
    },
  };
}

module.exports = { nextMinute, withFollowUp };
