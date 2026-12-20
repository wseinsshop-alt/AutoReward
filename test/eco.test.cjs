const { test } = require('node:test');
const assert = require('node:assert/strict');
const { browserOptions } = require('../index.cjs');

test('eco uses full Chromium without a display and preserves graphical login', () => {
  const eco = browserOptions(true, 'Europe/Moscow');
  assert.equal(eco.channel, 'chromium');
  assert.equal(eco.headless, true);
  assert.equal(browserOptions(false, 'Europe/Moscow').headless, false);
});

const { runBrowser } = require('../index.cjs');
const { createSchedule } = require('../schedule.cjs');

// The fake storefront always shows the Steam sign-in prompt. Observing that
// prompt proves a check was started, without recording an attempt or clicking.
async function simulateStartup(t, requestedAt, readyAt, lastAttempt = '') {
  const request = new Date(requestedAt);
  t.mock.timers.enable({ apis: ['Date'], now: request.getTime() });
  const messages = [];
  t.mock.method(console, 'log', msg => messages.push(msg));
  const locator = {
    filter() { return this; }, first() { return this; },
    locator() { return this; }, getByRole() { return this; },
    getByText() { return this; }, isVisible: async () => false,
  };
  let iterations = 0;
  const page = {
    ...locator,
    getByText(pattern) {
      return pattern.test('Войти через Steam') ? { ...locator, isVisible: async () => true } : locator;
    },
    url: () => 'https://404rust.ru/store/?view=promo&project=vanilla2x',
    goto: async () => {
      t.mock.timers.setTime(Date.parse(readyAt));
      return { ok: () => true };
    },
    isClosed: () => iterations++ > 0,
  };
  const chromium = { launchPersistentContext: async () => ({
    pages: () => [page], close: async () => {},
  }) };
  await runBrowser(createSchedule({}), lastAttempt, true, chromium, request);
  return messages.filter(line => line.includes('магазин просит войти через Steam')).length;
}

test('the 05:08 check survives a slow browser startup within the same window', async t => {
  assert.equal(await simulateStartup(t, '2026-03-01T02:08:50Z', '2026-03-01T02:09:59.995Z'), 1);
});

test('a late launch must never start a check after the window closes', async t => {
  assert.equal(await simulateStartup(t, '2026-03-01T02:08:50Z', '2026-03-01T02:10:59.995Z'), 0);
});

test('a restart between scheduled checks does not invent an extra slot', async t => {
  assert.equal(await simulateStartup(t, '2026-03-01T02:03:00Z', '2026-03-01T02:03:59.995Z'), 0);
});

test('a recorded attempt still blocks a delayed check', async t => {
  assert.equal(await simulateStartup(t, '2026-03-01T02:08:50Z', '2026-03-01T02:09:59.995Z', '2026-03-01'), 0);
});

test('a later scheduled minute replaces the pending check instead of duplicating it', async t => {
  assert.equal(await simulateStartup(t, '2026-03-01T02:00:00Z', '2026-03-01T02:02:59.995Z'), 1);
});

test('a pending check cannot be carried into another day', async t => {
  assert.equal(await simulateStartup(t, '2026-03-01T02:08:50Z', '2026-03-02T02:01:59.995Z'), 0);
});
