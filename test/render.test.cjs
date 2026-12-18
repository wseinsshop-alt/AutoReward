const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { waitForPromo, createPageCheck } = require('../index.cjs');

test('delayed storefront, empty page, guard and existing activation', async t => {
  const browser = await chromium.launch({ executablePath: chromium.executablePath() });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('https://store.404rust.ru/promo');
  const button = page.getByRole('button', { name: 'Использовать промокод' }).filter({ visible: true });
  const activated = page.getByText('Сегодня код уже активирован').filter({ visible: true }).first();
  const inspect = createPageCheck(page, activated);
  assert.equal(await waitForPromo(page, button, activated, 100), false);
  await page.setContent('<p>Устанавливаем защищённое соединение…</p>');
  assert.match(await inspect(), /проверки/);
  await page.setContent('<script>setTimeout(()=>document.body.innerHTML="<button>Использовать промокод</button>",200)</script>');
  assert.equal(await waitForPromo(page, button, activated, 3000), true);
  assert.equal(await button.count(), 1);
  await page.setContent('<div>Сегодня код уже активирован</div>');
  assert.equal(await waitForPromo(page, button, activated, 1000), true);
  assert.match(await inspect({ beforeClick: true }), /активирован/);
});
