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

async function openPromoPage(page) {
  try {
    const response = await page.goto(promoUrl.href, { waitUntil: 'domcontentloaded' });
    if (response?.ok()) return;
    console.warn('Страница промокода: ' + (response ? 'HTTP ' + response.status() : 'нет ответа') + '.');
  } catch (error) {
    console.warn('Страница промокода не загрузилась (' + error.name + ').');
  }
  console.warn('Открой Chromium через VNC, чтобы проверить страницу.');
}

function createTestPageCheck(page) {
  const navigation = page.locator('header, [role="banner"], nav');
  const signIn = page.getByText(/^(?:войти(?:\s+(?:через|в)\s+steam)?|вход через steam)$/i)
    .filter({ visible: true }).first();
  const balance = navigation.getByText(/^(?:баланс\s*:?\s*)?\d[\d\s.,]*\s*(?:₽|руб\.?|RUB)$/i)
    .filter({ visible: true }).first();
  const accountName = /^(?:мой профиль|профиль|мой аккаунт|аккаунт|личный кабинет|выйти)$/i;
  const account = navigation.getByRole('link', { name: accountName })
    .or(navigation.getByRole('button', { name: accountName })).filter({ visible: true }).first();
  const verification = page.getByText(/проверяем[,]?\s*что вы человек/i)
    .filter({ visible: true }).first();

  return async () => {
    if (await verification.isVisible()) return 'магазин ждёт ручной проверки в Chromium.';
    if (!isPromoPage(page)) return 'открой страницу промокода в Chromium.';
    if (await signIn.isVisible()) return 'магазин просит войти через Steam.';
    if (!await account.isVisible() && !await balance.isVisible()) {
      return 'на странице не найден баланс или меню аккаунта. Проверь вход через Steam в Chromium.';
    }
    return null;
  };
}

async function main() {
  const schedule = createSchedule();
  let lastAttempt = await loadLastAttempt();
  const browser = await chromium.launchPersistentContext('./browser-profile', {
    headless: false,
  });

  try {
    const page = browser.pages()[0] ?? await browser.newPage();
    await openPromoPage(page);
    if (process.env.NOTIFY_SOCKET) {
      await runFile('/usr/bin/systemd-notify', ['--ready']);
    }
    console.log('Chromium запущен. При необходимости войди через Steam в браузере VPS.');
    console.log(schedule.testMode
      ? 'Тестовый режим. Проверка каждые 2 минуты.'
      : schedule.time + ' (' + schedule.timeZone + '), окно ' + schedule.duration + ' мин.');

    const button = page.getByRole('button', { name: 'Использовать промокод', exact: true })
      .filter({ visible: true });
    const inspectTestPage = createTestPageCheck(page);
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

      const pageProblem = schedule.testMode ? await inspectTestPage() : null;
      if (pageProblem) {
        console.log('Проверка: ' + pageProblem);
        await delay(5000);
        continue;
      }

      const buttonCount = isPromoPage(page) ? await button.count() : 0;
      const isVisible = buttonCount === 1;
      if (isVisible && !wasVisible && !windowDate) {
        console.log('Кнопка найдена. Ожидание окна запуска.');
      }
      wasVisible = isVisible;

      const canClick = windowDate && isVisible &&
        await button.click({ trial: true, timeout: 1000 }).then(() => true, () => false);

      if (schedule.testMode) {
        const status = canClick ? 'кнопка доступна.'
          : buttonCount > 1 ? 'найдено несколько видимых кнопок.'
          : 'кнопка пока недоступна.';
        const attempted = lastAttempt === windowDate ? ' Попытка за ' + windowDate + ' уже записана.' : '';
        console.log('Проверка: ' + status + attempted);
      }

      if (canClick && lastAttempt !== windowDate && isPromoPage(page) &&
          (!schedule.testMode || !await inspectTestPage()) && schedule.currentWindow() === windowDate) {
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
