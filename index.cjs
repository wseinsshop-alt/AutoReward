const { chromium } = require('playwright');
const { execFile } = require('node:child_process');
const { readFile, rename, writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { createSchedule } = require('./schedule.cjs');

const runFile = promisify(execFile);
const promoUrl = new URL('https://store.404rust.ru/promo');
const attemptFile = 'last-attempt.txt';
const temporaryAttemptFile = attemptFile + '.tmp';

async function loadLastAttempt() {
  try {
    return (await readFile(attemptFile, 'utf8')).trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }
}

function isPromoPage(page) {
  const url = new URL(page.url());
  return url.origin === promoUrl.origin && url.pathname.replace(/\/$/, '') === promoUrl.pathname;
}

async function main() {
  const schedule = createSchedule();
  let lastAttempt = await loadLastAttempt();
  const browser = await chromium.launchPersistentContext('./browser-profile', {
    headless: false,
  });

  try {
    const page = browser.pages()[0] ?? await browser.newPage();
    const response = await page.goto(promoUrl.href, { waitUntil: 'domcontentloaded' });
    if (!response || !response.ok()) {
      const reason = response ? 'HTTP ' + response.status() : 'нет ответа';
      throw new Error('Не удалось открыть страницу промокода (' + reason + ').');
    }
    if (process.env.NOTIFY_SOCKET) {
      await runFile('/usr/bin/systemd-notify', ['--ready']);
    }
    console.log('Страница открыта. При необходимости войди через Steam в браузере VPS.');
    console.log(schedule.testMode
      ? 'Тестовый режим. Проверка каждые 2 минуты.'
      : schedule.time + ' (' + schedule.timeZone + '), окно ' + schedule.duration + ' мин.');

    const button = page.getByRole('button', { name: 'Использовать промокод', exact: true });
    const header = page.locator('header, [role="banner"]');
    const balance = header.getByText(/^\d[\d\s.,]*\s*(?:₽|руб\.?)$/i).filter({ visible: true }).first();
    const signIn = header.getByText(/^(?:войти|войти через steam|вход через steam)$/i)
      .filter({ visible: true }).first();
    const hasSession = async () => isPromoPage(page) && await balance.isVisible() && !await signIn.isVisible();
    let wasVisible = false;
    let lastWindow = null;
    let nextCheck = 0;

    while (!page.isClosed()) {
      const windowDate = schedule.currentWindow();
      if (lastWindow && !windowDate && lastAttempt !== lastWindow) {
        console.log(lastWindow + ': окно запуска закончилось без нажатия. Проверь, открыта ли вкладка и доступна ли кнопка.');
      }
      if (!schedule.testMode && windowDate !== lastWindow) nextCheck = 0;
      lastWindow = windowDate;

      const now = performance.now();
      if (windowDate && (now < nextCheck || (!schedule.testMode && lastAttempt === windowDate))) {
        await delay(5000);
        continue;
      }
      if (windowDate) nextCheck = now + schedule.interval * 60_000;

      const signedIn = !schedule.testMode || await hasSession();
      const isVisible = signedIn && isPromoPage(page) && await button.count() === 1 && await button.isVisible();
      if (isVisible && !wasVisible && !windowDate) {
        console.log('Кнопка найдена. Ожидание окна запуска.');
      }
      wasVisible = isVisible;

      const canClick = windowDate && lastAttempt !== windowDate && isVisible &&
        await button.click({ trial: true, timeout: 1000 }).then(() => true, () => false);

      if (schedule.testMode) {
        if (!signedIn) {
          console.log('Проверка: вход через Steam не подтверждён.');
        } else if (lastAttempt === windowDate) {
          console.log('Проверка: вход подтверждён. Попытка за ' + windowDate + ' уже записана.');
        } else if (!canClick) {
          console.log('Проверка: вход подтверждён. Кнопка пока недоступна.');
        }
      }

      if (canClick &&
          (!schedule.testMode || await hasSession()) &&
          schedule.currentWindow() === windowDate) {
        // Record the attempt before clicking so a restart cannot silently repeat it.
        await writeFile(temporaryAttemptFile, windowDate + '\n', { mode: 0o600 });
        await rename(temporaryAttemptFile, attemptFile);
        lastAttempt = windowDate;

        try {
          await button.click({ timeout: 5000 });
          console.log(windowDate + ': кнопка нажата. Начисление проверь по балансу.');
        } catch (error) {
          console.error(windowDate + ': нажатие не подтверждено (' + error.name + ').');
        }
      }

      await delay(5000);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
