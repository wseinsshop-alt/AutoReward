const { existsSync } = require('node:fs');
const { execFile } = require('node:child_process');
const { constants, copyFile, readFile, rename, writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify, stripVTControlCharacters } = require('node:util');
const { createSchedule } = require('./schedule.cjs');

const runFile = promisify(execFile);
const promoUrl = new URL('https://store.404rust.ru/promo');
const verificationPending = 'магазин ждёт проверки в Chromium. Если экран не исчезает, открой браузер на VPS.';
const attemptFile = 'last-attempt.txt';

async function loadLastAttempt(schedule, file = attemptFile) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }
  // An intentional rollback of the very first attempt writes one newline.
  if (raw === '\n') return '';
  const date = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const parsed = new Date(date);
    if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) return date;
  }
  const backup = file + '.corrupt-' + Date.now();
  await copyFile(file, backup, constants.COPYFILE_EXCL);
  const blocked = schedule.currentWindow() ?? '';
  await saveLastAttempt(blocked, file);
  console.warn('Повреждённая отметка сохранена в', backup,
    blocked ? 'Текущее окно пропущено.' : 'Ожидание следующего окна.');
  return blocked;
}

async function saveLastAttempt(date, file = attemptFile) {
  await writeFile(file + '.tmp', date + '\n', { mode: 0o600, flush: true });
  await rename(file + '.tmp', file);
}

function timedOutBeforeInput(error) {
  if (!(error instanceof require('playwright').errors.TimeoutError)) return false;
  // The pinned Playwright version logs this marker before it sends mouse input.
  // If the log format changes or delivery is uncertain, keep the attempt recorded.
  const actionLog = stripVTControlCharacters(error.message).split('Call log:\n')[1] ?? '';
  return /^\s*- waiting for /m.test(actionLog) && !actionLog.includes('performing click action');
}

async function claimPromo({
  button, windowDate, lastAttempt, stillEligible,
  readAlreadyActivated = async () => false, recordAttempt = saveLastAttempt,
}) {
  // Record before clicking so a restart after input cannot repeat the attempt.
  await recordAttempt(windowDate);
  let eligible = false;
  try {
    eligible = await stillEligible();
  } finally {
    if (!eligible) await recordAttempt(lastAttempt);
  }
  if (!eligible) return lastAttempt;

  try {
    await button.click({ timeout: 5000 });
  } catch (error) {
    if (timedOutBeforeInput(error)) {
      await recordAttempt(lastAttempt);
      console.log(windowDate + ': кнопка стала недоступна перед нажатием. Проверка повторится в пределах окна.');
      return lastAttempt;
    }
    console.error(windowDate + ': нажатие не подтверждено (' + error.name + '). Проверь баланс в магазине.');
    return windowDate;
  }

  console.log(windowDate + ': кнопка нажата.');
  const alreadyActivated = await readAlreadyActivated().catch(() => false);
  console.log(windowDate + ': ' + (alreadyActivated
    ? 'магазин показывает «Сегодня код уже активирован».'
    : 'проверь начисление по балансу.'));
  return windowDate;
}

function isPromoPage(page) {
  const url = new URL(page.url());
  return url.origin === promoUrl.origin && url.pathname.replace(/\/$/, '') === promoUrl.pathname;
}

// A successful navigation can still be showing the site's loading screen.
async function waitForPromo(page, button, activated, timeout = 15000) {
  const ready = button.or(activated).first();
  try {
    await ready.waitFor({ state: 'visible', timeout });
    return isPromoPage(page);
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    return false;
  }
}

async function openPromoPage(page, refresh = false) {
  try {
    const options = { waitUntil: 'domcontentloaded', timeout: 45_000 };
    const response = refresh ? await page.reload(options) : await page.goto(promoUrl.href, options);
    if (response?.ok()) return true;
    console.warn('Страница промокода: ' + (response ? 'HTTP ' + response.status() : 'нет ответа') + '.');
  } catch (error) {
    const code = String(error.message || '').match(/(?:net::)?ERR_[A-Z0-9_]+/)?.[0];
    console.warn('Страница промокода не загрузилась (' + error.name + (code ? ': ' + code : '') + ').');
  }
  console.warn('Открой Chromium на VPS через помощник для входа.');
  return false;
}

function recoverableBrowserPage(url) {
  return url === 'about:blank' || url.startsWith('chrome-error://');
}

async function refreshPromoPage(page, inspectPage, { windowDate, lastAttempt, refreshedWindow, needsRecovery }) {
  let pageProblem = await inspectPage();
  if (lastAttempt === windowDate || refreshedWindow === windowDate) {
    return { pageProblem, refreshedWindow, needsRecovery };
  }

  const recovering = needsRecovery && recoverableBrowserPage(page.url());
  if (pageProblem && !recovering) return { pageProblem, refreshedWindow, needsRecovery };

  const loaded = await openPromoPage(page, !recovering);
  pageProblem = await inspectPage();
  if (!loaded && !pageProblem) pageProblem = 'страница промокода не загрузилась.';
  return {
    pageProblem,
    refreshedWindow: loaded && !pageProblem ? windowDate : refreshedWindow,
    needsRecovery: !loaded,
  };
}

function createPageCheck(page, alreadyActivated) {
  const signIn = page.getByText(/^(?:войти\s+(?:через|в)\s+steam|вход через steam)$/i)
    .filter({ visible: true }).first();
  const verification = page.getByText(/проверяем[,]?\s*что вы человек|устанавливаем защищённое соединение/i)
    .filter({ visible: true }).first();

  return async ({ beforeClick = false } = {}) => {
    if (await verification.isVisible()) return verificationPending;
    if (!isPromoPage(page)) return 'открой страницу промокода в Chromium.';
    if (await signIn.isVisible()) return 'магазин просит войти через Steam.';
    // A previous day's status must not block the first refresh of a new window.
    if (beforeClick && await alreadyActivated.isVisible()) return 'сегодня код уже активирован.';
    return null;
  };
}

// Wake on the next minute boundary, including across timezone changes.
function idleDelay(date = new Date()) {
  return 60_000 - (date.getTime() % 60_000);
}

// The installer downloads full Chromium only. Use its built-in headless mode.
function browserOptions(eco) {
  return {
    headless: eco,
    channel: 'chromium',
    args: ['--disk-cache-size=8388608'],
  };
}

async function main() {
  if (process.env.REWARD_MANUAL === '1') return runManualBrowser();
  const schedule = createSchedule();
  const eco = !schedule.testMode && (process.env.REWARD_ECO === undefined
    ? existsSync('eco.enabled') : process.env.REWARD_ECO === '1');
  let lastAttempt = await loadLastAttempt(schedule);
  if (!eco) return runBrowser(schedule, lastAttempt, false);

  console.log('Экономный режим. Chromium запускается только в окне проверки.');
  if (process.env.NOTIFY_SOCKET) await runFile('/usr/bin/systemd-notify', ['--ready']);
  for (;;) {
    const current = schedule.currentWindow();
    if (current && current !== lastAttempt) {
      await require('./slot.cjs')(async () => {
        if (schedule.currentWindow() === current) await runBrowser(schedule, lastAttempt, true);
      });
      // The persisted marker stays authoritative even after an uncertain click.
      lastAttempt = await loadLastAttempt(schedule);
    }
    await delay(idleDelay());
  }
}

// The manual session does not run the scheduler or interfere with user navigation.
async function runManualBrowser(chromium = require('playwright').chromium) {
  const browser = await chromium.launchPersistentContext('./browser-profile', browserOptions(false));
  let finish;
  const closed = new Promise(resolve => { finish = resolve; });
  const stop = () => { browser.close().catch(finish); };
  browser.once('close', finish);
  process.once('SIGTERM', stop);
  try {
    const page = browser.pages()[0] ?? await browser.newPage();
    if (process.env.NOTIFY_SOCKET) await runFile('/usr/bin/systemd-notify', ['--ready']);
    console.log('Ручной вход: автоматические действия приостановлены.');
    await openPromoPage(page);
    if (browser.pages().length === 0) finish();
    await closed;
  } finally {
    process.removeListener('SIGTERM', stop);
    browser.removeListener('close', finish);
    await browser.close().catch(() => {});
  }
}

async function runBrowser(schedule, lastAttempt, eco, chromium = require('playwright').chromium) {
  const browser = await chromium.launchPersistentContext('./browser-profile', browserOptions(eco));

  try {
    const page = browser.pages()[0] ?? await browser.newPage();
    if (!eco && process.env.NOTIFY_SOCKET) {
      await runFile('/usr/bin/systemd-notify', ['--ready']);
    }
    const openingWindow = schedule.currentWindow();
    const loaded = await openPromoPage(page);
    let refreshedWindow = loaded && isPromoPage(page) ? openingWindow : null;
    let needsRecovery = !loaded;
    if (!eco) console.log('Chromium запущен. При необходимости войди через Steam в браузере VPS.');
    console.log(schedule.testMode
      ? 'Тестовый режим. Проверка каждые 2 минуты.'
      : schedule.time + ' (' + schedule.timeZone + '), окно ' + schedule.duration + ' мин.');

    const button = page.getByRole('button', { name: /^использовать\s+промокод$/i })
      .filter({ visible: true });
    const alreadyActivated = page.getByText(/^сегодня\s+код\s+уже\s+активирован(?=[\s.!]|$)/i)
      .filter({ visible: true }).first();
    const readAlreadyActivated = async () => {
      if (!isPromoPage(page)) return false;
      await alreadyActivated.waitFor({ state: 'visible', timeout: 15000 });
      return isPromoPage(page);
    };
    const inspectPage = createPageCheck(page, alreadyActivated);
    let lastWindow = null;
    let nextCheck = 0;

    while (!page.isClosed()) {
      const windowDate = schedule.currentWindow();
      if (lastWindow && !windowDate && lastAttempt !== lastWindow) {
        console.log(lastWindow + ': окно запуска закончилось без нажатия. Проверь, открыта ли вкладка и доступна ли кнопка.');
      }
      if (!schedule.testMode && windowDate !== lastWindow) nextCheck = 0;
      lastWindow = windowDate;

      if (!windowDate || (!schedule.testMode && windowDate === lastAttempt)) {
        if (eco) return;
        // Only retry a failed initial navigation on a browser error/blank page.
        // Leave sign-in and manual verification pages untouched.
        if (needsRecovery && recoverableBrowserPage(page.url())) {
          needsRecovery = !await openPromoPage(page);
        }
        await delay(idleDelay());
        continue;
      }

      const now = performance.now();
      if (now < nextCheck) {
        await delay(5000);
        continue;
      }
      nextCheck = now + schedule.interval * 60_000;
      const check = await refreshPromoPage(page, inspectPage, {
        windowDate, lastAttempt, refreshedWindow, needsRecovery,
      });
      ({ refreshedWindow, needsRecovery } = check);
      // Give the storefront time to render. Never interact with a sign-in or challenge.
      if (!check.pageProblem && lastAttempt !== windowDate) {
        const ready = await waitForPromo(page, button, alreadyActivated);
        if (!ready) refreshedWindow = null;
      }
      const problem = check.pageProblem || await inspectPage({ beforeClick: true });
      if (problem) {
        // The guard can finish by itself. Recheck locally without forcing a reload.
        if (problem === verificationPending) {
          nextCheck = Math.min(nextCheck, performance.now() + 15000);
        }
        console.log('Проверка: ' + problem);
        await delay(5000);
        continue;
      }

      const buttonCount = isPromoPage(page) ? await button.count() : 0;
      const isVisible = buttonCount === 1;
      const canClick = isVisible &&
        await button.click({ trial: true, timeout: 5000 }).then(() => true, () => false);

      if (!canClick && lastAttempt !== windowDate) refreshedWindow = null;
      if (schedule.testMode || !canClick) {
        const status = canClick ? 'кнопка доступна.'
          : buttonCount > 1 ? 'найдено несколько видимых кнопок.'
          : 'кнопка пока недоступна.';
        const attempted = lastAttempt === windowDate ? ' Попытка за ' + windowDate + ' уже записана.' : '';
        console.log('Проверка: ' + status + attempted);
      }

      if (canClick && lastAttempt !== windowDate && schedule.currentWindow() === windowDate) {
        lastAttempt = await claimPromo({
          button, windowDate, lastAttempt, readAlreadyActivated,
          stillEligible: async () => !await inspectPage({ beforeClick: true }) && schedule.currentWindow() === windowDate,
        });
      }

      await delay(5000);
    }
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { waitForPromo, browserOptions, idleDelay, runBrowser, runManualBrowser, loadLastAttempt, claimPromo, refreshPromoPage, createPageCheck };
