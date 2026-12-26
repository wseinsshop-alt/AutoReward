const MINUTES_PER_DAY = 24 * 60;

function boundedNumber(label, raw, min, max) {
  const number = /^\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(label + ' должно быть числом от ' + min + ' до ' + max);
  }
  return number;
}

function createSchedule(env = process.env) {
  const testMode = env.PROMO_TEST_MODE === '1';
  const timeZone = env.PROMO_TIME_ZONE ?? 'Europe/Moscow';
  const hour = boundedNumber('PROMO_HOUR', env.PROMO_HOUR ?? '05', 0, 23);
  const minute = boundedNumber('PROMO_MINUTE', env.PROMO_MINUTE ?? '00', 0, 59);
  const duration = boundedNumber('PROMO_WINDOW_MINUTES', env.PROMO_WINDOW_MINUTES ?? '10', 1, 120);
  const interval = testMode ? 2 : boundedNumber('PROMO_INTERVAL_MINUTES', env.PROMO_INTERVAL_MINUTES ?? '2', 1, 120);
  const start = hour * 60 + minute;
  const end = start + duration;
  const time = [hour, minute].map((part) => String(part).padStart(2, '0')).join(':');
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  function localTime(date) {
    return Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  }

  return {
    testMode,
    time,
    timeZone,
    duration,
    interval,
    cycleDate(date) {
      const now = localTime(date);
      const beforeStart = Number(now.hour) * 60 + Number(now.minute) < start;
      const cycle = Date.UTC(Number(now.year), Number(now.month) - 1, Number(now.day) - Number(beforeStart));
      return new Date(cycle).toISOString().slice(0, 10);
    },
    // Align checks to the configured start, even after a slow load or restart.
    checkSlot(date = new Date()) {
      const now = localTime(date);
      const minutes = Number(now.hour) * 60 + Number(now.minute);
      const elapsed = (minutes - start + MINUTES_PER_DAY) % MINUTES_PER_DAY;
      return testMode ? Math.floor(date.getTime() / (interval * 60_000))
        : elapsed < duration && elapsed % interval === 0 ? elapsed : null;
    },
    currentWindow(date = new Date()) {
      const now = localTime(date);
      const nowMinute = Number(now.hour) * 60 + Number(now.minute);
      if (end > MINUTES_PER_DAY && nowMinute < end - MINUTES_PER_DAY) {
        const previousDay = Date.UTC(Number(now.year), Number(now.month) - 1, Number(now.day) - 1);
        return new Date(previousDay).toISOString().slice(0, 10);
      }
      if (testMode || (start <= nowMinute && nowMinute < end)) {
        return [now.year, now.month, now.day].join('-');
      }
      return null;
    },
  };
}

module.exports = { createSchedule };
