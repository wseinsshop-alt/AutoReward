const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { promoControls, checkPromo, waitForPromo } = require('../index.cjs');

const url = 'https://404rust.ru/store/?view=promo&project=vanilla2x';
const today = '2026-03-01';
const form = `<div class="ac-promo">
  <section><h2>WIPE</h2><p id="terms"></p></section>
  <form class="ac-activate" onsubmit="event.preventDefault(); document.title=this.elements.code.value;
    this.querySelector('[role=status]').textContent=window.reply">
    <label>Промокод<input name="code" value="OTHER"></label>
    <button type="submit">Активировать</button><div role="status"></div>
  </form></div>`;

test('WIPE storefront in Chromium', async t => {
  const browser = await chromium.launch({ executablePath: chromium.executablePath() });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main></main>' }));
  await page.goto(url);
  const controls = promoControls(page);
  const { button, used, inspect } = controls;
  const writes = [];
  const run = (options = {}) => checkPromo(page, controls, {
    windowDate: today, lastAttempt: '', schedule: { currentWindow: () => today },
    recordAttempt: async date => { writes.push(date); }, ...options,
  });

  await t.test('loading, verification and delayed rendering', async () => {
    assert.equal(await waitForPromo(page, button, used, 100), false);
    await page.setContent('<p>Устанавливаем защищённое соединение…</p>');
    assert.match(await inspect(), /проверки/);
    await page.evaluate(html => setTimeout(() => { document.body.innerHTML = html; }, 100), form);
    assert.equal(await waitForPromo(page, button, used, 3000), true);
  });

  await t.test('a temporary loading error leaves the attempt free', async () => {
    await page.setContent('<div class="ac-view"><div class="ac-error">Не удалось получить ответ от магазина.</div></div>');
    assert.equal(await run(), '');
    assert.deepEqual(writes, []);
  });

  const blocked = '<div class="ac-view"><div class="ac-blocked">Не удалось проверить профиль для выбранного режима. Обновить</div></div>';
  await t.test('persistent profile failure reloads only once and keeps the attempt free', async () => {
    let count = 0;
    const respond = route => {
      count++;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: blocked });
    };
    await page.route(url, respond);
    await page.setContent(blocked);
    assert.equal(await run({schedule: {currentWindow: () => null}}), '');
    await page.setContent(blocked + '<button>Войти через Steam</button>');
    assert.equal(await run(), '');
    assert.equal(count, 0);
    await page.setContent(blocked);
    assert.equal(await run(), '');
    assert.equal(count, 1);
    assert.deepEqual(writes, []);
    await page.unroute(url, respond);
  });

  await t.test('a recovered profile allows one submission', async () => {
    await page.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: form + '<script>window.reply="Код WIPE активирован."</script>' }), { times: 1 });
    await page.setContent(blocked);
    assert.equal(await run(), today);
    assert.equal(await page.title(), 'WIPE');
    assert.deepEqual(writes.splice(0), [today]);
    await page.goto(url);
  });

  await t.test('already claimed, not available, sign-in or duplicate forms never submit', async () => {
    for (const html of [
      form.replace('<p id="terms"></p>', '<p>Бонус уже получен.</p>'),
      form.replace('<p id="terms"></p>', '<p>Сейчас код недоступен.</p>'),
      '<button>Войти через Steam</button>' + form,
      form + form,
    ]) {
      await page.setContent(html);
      assert.equal(await run(), '');
      assert.equal(await page.title(), '');
    }
    assert.deepEqual(writes, []);
  });

  await t.test('another project and another offer are excluded', async () => {
    await page.goto(url.replace('vanilla2x', 'other'));
    await page.setContent(form);
    assert.equal(await run(), '');
    assert.equal(await controls.field.inputValue(), 'OTHER');
    await page.goto(url);
    await page.setContent(form.replace('WIPE', 'OTHER'));
    assert.equal(await button.count(), 0);
  });

  await t.test('respects a prefilled WIPE field and the actual project selector', async () => {
    const prefilled = form.replace('value="OTHER"', 'readonly value="WIPE"');
    const select = '<label class="ac-mode"><select><option value="other">X1</option></select></label>';
    await page.setContent(select + prefilled);
    assert.equal(await run(), '');
    assert.deepEqual(writes, []);
    await page.setContent(select.replace('other', 'vanilla2x') + prefilled);
    await page.evaluate(() => { window.reply = 'Код WIPE активирован. На баланс зачислено 50 ₽.'; });
    assert.equal(await run(), today);
    assert.equal(await page.title(), 'WIPE');
    assert.deepEqual(writes.splice(0), [today]);
    await page.goto(url);
  });

  await t.test('reads next activation from the offer without submitting the prefilled form', async () => {
    const next = 'Следующая активация с 01.03.2026, 05:08 МСК';
    await page.setContent(form.replace('<p id="terms"></p>',
      '<p>Бонус уже получен.</p><p>' + next + '</p>'));
    const times = [];
    assert.equal(await run({schedule:{currentWindow:()=>today, defer:(...args)=>times.push(args)}}), '');
    assert.deepEqual(times, [[next, today]]);
    assert.deepEqual(writes, []);
  });

  await t.test('a code change during the durable write cancels the click', async () => {
    await page.setContent(form);
    assert.equal(await run({recordAttempt: async date => {
      writes.push(date);
      if (date) await controls.field.fill('OTHER');
    }}), '');
    assert.deepEqual(writes.splice(0), [today, '']);
    assert.equal(await page.title(), '');
  });

  await t.test('only explicit local unavailability permits another attempt', async () => {
    await page.setContent(form);
    await page.evaluate(() => { window.reply = 'Этот код сейчас недоступен. Можно ввести другой.'; });
    assert.equal(await run(), '');
    assert.equal(await page.title(), 'WIPE');
    assert.deepEqual(writes.splice(0), [today, '']);
  });

  await t.test('success submits WIPE once and respects the recorded date', async () => {
    await page.setContent('<button>Активировать</button>' + form);
    await page.evaluate(() => { window.reply = 'Код WIPE активирован. На баланс зачислено 1 ₽.'; });
    assert.equal(await run(), today);
    assert.equal(await page.title(), 'WIPE');
    assert.equal(await controls.readResult(), 'success');
    assert.equal(await run({lastAttempt: today}), today);
    assert.deepEqual(writes, [today]);
  });
});
