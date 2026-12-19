const assert = require('node:assert/strict');
const test = require('node:test');
const { refreshPromoPage } = require('../index.cjs');

const state = {
  windowDate: '2026-12-03', lastAttempt: '2026-12-02', refreshedWindow: null, needsRecovery: true,
};

test('a failed navigation is retried in the same window and a successful load is reused', async (t) => {
  const promoUrl = 'https://404rust.ru/store/?view=promo&project=vanilla2x';
  let url = 'chrome-error://chromewebdata/';
  let requests = 0;
  const page = {
    url: () => url,
    goto: async (target) => {
      assert.equal(target, promoUrl);
      requests += 1;
      if (requests === 1) throw new Error('Temporary network error');
      url = promoUrl;
      return { ok: () => true };
    },
  };
  const inspectPage = async () => url === promoUrl ? null : 'открой страницу промокода в Chromium.';
  t.mock.method(console, 'warn', () => {});

  const failed = await refreshPromoPage(page, inspectPage, state);
  assert.equal(failed.refreshedWindow, null);
  assert.equal(failed.needsRecovery, true);
  const recovered = await refreshPromoPage(page, inspectPage, { ...state, ...failed });
  assert.deepEqual(recovered, { pageProblem: null, refreshedWindow: state.windowDate, needsRecovery: false });
  await refreshPromoPage(page, inspectPage, { ...state, ...recovered });
  assert.equal(requests, 2);
});

test('a login or manual verification page stays open after a failed navigation', async () => {
  const page = { url: () => 'https://steamcommunity.com/openid/login' };
  const message = 'магазин ждёт ручной проверки в Chromium.';

  assert.deepEqual(await refreshPromoPage(page, async () => message, state), {
    pageProblem: message, refreshedWindow: null, needsRecovery: true,
  });
});

test('a redirect to sign-in does not consume the successful refresh', async () => {
  let problem = null;
  let loads = 0;
  const page = {
    url: () => 'https://404rust.ru/store/?view=promo&project=vanilla2x',
    reload: async () => {
      if (++loads === 1) problem = 'Войдите через Steam';
      return { ok: () => true };
    },
  };
  const inspect = async () => problem;
  const login = await refreshPromoPage(page, inspect, state);
  assert.equal(login.refreshedWindow, null);
  await refreshPromoPage(page, inspect, { ...state, ...login });
  assert.equal(loads, 1);
  problem = null;
  const ready = await refreshPromoPage(page, inspect, { ...state, ...login });
  assert.equal(ready.refreshedWindow, state.windowDate);
  assert.equal(loads, 2);
});

test('the already activated status blocks another click even when the button is visible', async () => {
  const { createPageCheck } = require('../index.cjs');
  const hidden = { isVisible: async () => false, first() { return this; }, filter() { return this; } };
  const page = { url: () => 'https://404rust.ru/store/?view=promo&project=vanilla2x', getByText: () => hidden };
  let activated = true;
  const inspect = createPageCheck(page, { isVisible: async () => activated });
  assert.match(await inspect({ beforeClick: true }), /уже получен/);
  assert.equal(await inspect(), null);
  page.reload = async () => {
    activated = false;
    return { ok: () => true };
  };
  const result = await refreshPromoPage(page, inspect, state);
  assert.equal(result.refreshedWindow, state.windowDate);
  assert.equal(await inspect({ beforeClick: true }), null);
});

test('eco closes the browser when the window ends during startup', async () => {
  const { runBrowser } = require('../index.cjs');
  const locator = { filter() { return this; }, first() { return this; } };
  const page = {
    goto: async () => ({ ok: () => true }),
    url: () => 'https://404rust.ru/store/?view=promo&project=vanilla2x',
    getByRole: () => locator, getByText: () => locator, isClosed: () => false,
  };
  let closed = 0;
  const chromium = { launchPersistentContext: async () => ({
    pages: () => [page], close: async () => { closed++; },
  }) };
  await runBrowser({currentWindow: () => null}, '', true, chromium);
  assert.equal(closed, 1);
});

test('manual browser opens the page without running scheduled click logic', async () => {
  const { EventEmitter } = require('node:events');
  const { runManualBrowser } = require('../index.cjs');
  const browser = new EventEmitter();
  let closed = false, navigated = false;
  const page = { goto: async (target) => {
    assert.equal(target, 'https://404rust.ru/store/?view=promo&project=vanilla2x');
    navigated = true;
    browser.emit('close');
    return { ok: () => true };
  } };
  browser.pages = () => [page];
  browser.close = async () => { closed = true; };
  await runManualBrowser({ launchPersistentContext: async () => browser });
  assert.equal(navigated, true);
  assert.equal(closed, true);
});
