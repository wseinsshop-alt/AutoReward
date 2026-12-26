const { existsSync, readFileSync, statSync } = require('node:fs');
const { execFile } = require('node:child_process');
const { constants, copyFile, readFile, rename, writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify, stripVTControlCharacters } = require('node:util');
const { createSchedule } = require('./schedule.cjs');

const { withFollowUp } = require('./followup.cjs');
const runFile = promisify(execFile);
const promoUrl = new URL('https://404rust.ru/store/?view=promo&project=vanilla2x');
const verificationPending = 'магазин ждёт проверки в Chromium. Если экран не исчезает, откройте браузер на VPS.';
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
  readResult = async () => 'unknown', recordAttempt = saveLastAttempt,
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
    console.error(windowDate + ': нажатие не подтверждено (' + error.name + '). Проверьте баланс в магазине.');
    return windowDate;
  }

  console.log(windowDate + ': кнопка нажата.');
  const status = await readResult().catch(() => 'unknown');
  if (status === 'unavailable') {
    // This specific validation message is shown before the store sends a request.
    await recordAttempt(lastAttempt);
    console.log(windowDate + ': WIPE пока недоступен. Повтор в пределах окна.');
    return lastAttempt;
  }
  console.log(windowDate + ': ' + ({
    success: 'магазин подтвердил активацию WIPE.',
    used: 'бонус уже получен.',
  }[status] ?? 'начисление не подтверждено. Проверьте историю баланса.'));
  return windowDate;
}

function isPromoPage(page) {
  const url = new URL(page.url());
  return url.origin === promoUrl.origin && url.pathname.replace(/\/$/, '') === '/store'
    && [...promoUrl.searchParams].every(([key, value]) =>
      url.searchParams.getAll(key).length === 1 && url.searchParams.get(key) === value);
}

function promoControls(page) {
  const visible = locator => locator.filter({ visible: true });
  const panel = page.locator('.ac-promo').filter({
    has: page.getByRole('heading', { name: /^WIPE$/i }),
  });
  const form = panel.locator('form.ac-activate');
  const mode = visible(page.locator('.ac-mode select'));
  const next = visible(panel.getByText(/^Следующая активация с /i)).first();
  const field = visible(form.locator('input[name="code"]'));
  const button = visible(form.getByRole('button', { name: /^Активировать$/i }));
  const used = visible(panel.getByText(/^Бонус уже получен[.!]?$/i)).first();
  const unavailable = visible(panel.getByText(/^Сейчас код недоступен[.!]?$/i)).first();
  const loadError = visible(page.locator('.ac-view > .ac-error, .ac-view > .ac-blocked')).first();
  const profileError = visible(page.locator('.ac-view > .ac-blocked, .ac-view > .ac-error')
    .filter({ hasText: /Не удалось проверить профиль для выбранного режима/i })).first();
  const result = form.getByRole('status');
  const success = visible(result.filter({ hasText: /^Код WIPE активирован(?:[.!]|\s|$)/i }));
  const rejected = visible(result.filter({ hasText: /^Этот код сейчас недоступен\. Можно ввести другой\.$/i }));
  const inspect = createPageCheck(page, used);
  const correctProject = async () => !await mode.count()
    || (await mode.count() === 1 && await mode.inputValue({ timeout: 1500 }) === 'vanilla2x');

  async function readResult() {
    await success.or(used).or(rejected).or(form.getByRole('alert')).first()
      .waitFor({ state: 'visible', timeout: 20000 });
    if (!isPromoPage(page) || !await correctProject()) return 'unknown';
    if (await success.isVisible()) {
      const text = await success.innerText({ timeout: 1500 });
      const amount = /На баланс зачислено\s+([0-9]+(?:[.,]\d{1,2})?)\s*₽/iu.exec(text);
      if (amount) console.log('Подтверждённое зачисление WIPE: ' + amount[1] + ' ₽.');
      return 'success';
    }
    if (await used.isVisible()) return 'used';
    return await rejected.isVisible() ? 'unavailable' : 'unknown';
  }

  return { field, button, used, unavailable, rejected, loadError, profileError, inspect, readResult, next, correctProject };
}

// Keep the attempt unrecorded until the correct form is filled and actionable.
async function checkPromo(page, controls, { windowDate, lastAttempt, schedule, recordAttempt }) {
  const { field, button, used, unavailable, rejected, inspect, readResult } = controls;
  if (lastAttempt === windowDate || !isPromoPage(page)) return lastAttempt;
  // Only retry a failed profile lookup, before filling or submitting anything.
  for (let retry = 0; ; retry++) {
    const ready = await waitForPromo(page, button, used.or(controls.loadError), 35000);
    const problem = await inspect();
    if (!problem && !await controls.correctProject()) {
      console.log('Проверка: выбран другой режим магазина. Ожидается Классика X2.');
      return lastAttempt;
    }
    if (!problem && await used.isVisible()) {
      console.log('Проверка: бонус уже получен.');
      if (schedule.defer && await controls.next.isVisible()) {
        schedule.defer(await controls.next.innerText({ timeout: 1500 }), windowDate);
      }
      return lastAttempt;
    }
    if (problem) {
      console.log('Проверка: ' + problem);
      return lastAttempt;
    }
    if (await controls.profileError.isVisible()) {
      console.log('Проверка: не удалось проверить профиль. Проверьте доступ к store.404rust.ru с VPS.');
      if (retry || schedule.currentWindow() !== windowDate || !isPromoPage(page)) return lastAttempt;
      if (!await openPromoPage(page, true) || !isPromoPage(page)) return lastAttempt;
      continue;
    }
    if (!ready || await controls.loadError.isVisible()) {
      console.log('Проверка: магазин не загрузил форму WIPE. Повтор в пределах окна.');
      return lastAttempt;
    }
    break;
  }
  if (await unavailable.isVisible() || await rejected.isVisible()) {
    console.log('Проверка: WIPE пока недоступен.');
    return lastAttempt;
  }
  if (await field.count() !== 1 || await button.count() !== 1) {
    console.log('Проверка: не найдена однозначная форма WIPE.');
    return lastAttempt;
  }
  const eligible = async () => !await inspect({ beforeClick: true }) && await controls.correctProject()
    && !await unavailable.isVisible() && !await rejected.isVisible()
    && await field.inputValue({ timeout: 1500 }) === 'WIPE'
    && await button.isEnabled({ timeout: 1500 }) && schedule.currentWindow() === windowDate;
  try {
    if (schedule.currentWindow() !== windowDate) return lastAttempt;
    // The current store pre-fills WIPE for an available offer. Do not clear it.
    if (await field.inputValue({ timeout: 1500 }) !== 'WIPE') {
      await field.fill('WIPE', { timeout: 5000 });
    }
    await button.click({ trial: true, timeout: 5000 });
    if (!await eligible()) return lastAttempt;
  } catch {
    console.log('Проверка: поле или кнопка пока недоступны.');
    return lastAttempt;
  }
  return claimPromo({
    button, windowDate, lastAttempt, recordAttempt, readResult, stillEligible: eligible,
  });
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
  console.warn('Откройте Chromium на VPS через помощник для входа.');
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
    if (!isPromoPage(page)) return 'откройте страницу промокода в Chromium.';
    if (await signIn.isVisible()) return 'магазин просит войти через Steam.';
    // A previous day's status must not block the first refresh of a new window.
    if (beforeClick && await alreadyActivated.isVisible()) return 'бонус уже получен.';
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
    locale: 'ru-RU',
    args: ['--disk-cache-size=8388608'],
  };
}

async function main() {
  if (process.env.REWARD_MANUAL === '1') return runManualBrowser();
  const schedule = withFollowUp(createSchedule());
  const eco = !schedule.testMode && (process.env.REWARD_ECO === undefined
    ? existsSync('eco.enabled') : process.env.REWARD_ECO === '1');
  let lastAttempt = await loadLastAttempt(schedule);
  if (!eco) return runBrowser(schedule, lastAttempt, false);

  console.log('Экономный режим. Chromium запускается только в окне проверки.');
  console.log('WIPE: ' + schedule.time + ' (' + schedule.timeZone + '), окно ' +
    schedule.duration + ' мин., шаг ' + schedule.interval + ' мин.');
  if (process.env.NOTIFY_SOCKET) await runFile('/usr/bin/systemd-notify', ['--ready']);
  for (;;) {
    const requestedAt = new Date();
    const current = schedule.currentWindow(requestedAt);
    if (current && current !== lastAttempt && schedule.checkSlot(requestedAt) !== null) {
      await require('./slot.cjs')(async () => {
        if (schedule.currentWindow() === current) {
          await runBrowser(schedule, lastAttempt, true, undefined, requestedAt);
        } else {
          console.log(current + ': окно завершилось во время ожидания свободного Chromium.');
        }
      });
      // The persisted marker stays authoritative even after an uncertain click.
      lastAttempt = await loadLastAttempt(schedule);
    }
    await delay(idleDelay());
  }
}

// Check the exact lease as well as process identity. PID reuse, zombies,
// missing markers and unreadable /proc entries all invalidate manual mode.
function manualSessionAlive(expected, read = readFileSync, getStat = statSync) {
  const match = /^([1-9][0-9]*) ([0-9]+)$/.exec(expected ?? '');
  if (!match) return false;
  try {
    const marker = '/run/rust404promo-manual';
    if (read(marker, 'utf8').trim() !== expected) return false;
    // A suspended helper cannot renew its lease.
    if (Date.now() - getStat(marker).mtimeMs >= 300_000) return false;
    const stat = read('/proc/' + match[1] + '/stat', 'utf8');
    const end = stat.lastIndexOf(') ');
    if (end < 0) return false;
    const fields = stat.slice(end + 2).trim().split(/\s+/);
    return !/^[ZXx]$/.test(fields[0]) && fields[19] === match[2];
  } catch {
    return false;
  }
}

// The manual session does not run the scheduler or interfere with user navigation.
async function runManualBrowser(chromium = require('playwright').chromium, {
  owner = process.env.REWARD_MANUAL_OWNER, ownerAlive = manualSessionAlive, pollMs = 3000,
} = {}) {
  const browser = await chromium.launchPersistentContext('./browser-profile', browserOptions(false));
  let finish;
  let stopping = false;
  let watchdog, closeTimeout;
  const closed = new Promise(resolve => { finish = resolve; });
  const stop = () => {
    if (stopping) return;
    stopping = true;
    // If Chromium stops answering, let systemd reap the service cgroup.
    closeTimeout = setTimeout(() => process.exit(1), 15_000);
    closeTimeout.unref();
    browser.close().then(finish, finish);
  };
  const checkOwner = () => {
    if (!stopping && !ownerAlive(owner)) {
      console.log('Ручной сеанс завершён или потерян. Возврат к автоматическому режиму.');
      stop();
    }
  };
  browser.once('close', finish);
  process.once('SIGTERM', stop);
  try {
    const page = browser.pages()[0] ?? await browser.newPage();
    if (process.env.NOTIFY_SOCKET) await runFile('/usr/bin/systemd-notify', ['--ready']);
    console.log('Ручной вход: автоматические действия приостановлены.');
    if (owner || process.env.REWARD_MANUAL === '1') {
      watchdog = setInterval(checkOwner, pollMs);
      checkOwner();
    }
    if (!stopping) await openPromoPage(page);
    if (browser.pages().length === 0) finish();
    await closed;
  } finally {
    clearInterval(watchdog);
    process.removeListener('SIGTERM', stop);
    browser.removeListener('close', finish);
    await browser.close().catch(() => {});
    clearTimeout(closeTimeout);
  }
}

async function runBrowser(schedule, lastAttempt, eco, chromium = require('playwright').chromium,
  requestedAt = new Date()) {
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
    if (!eco) console.log('Chromium запущен. При необходимости войдите через Steam в браузере VPS.');
    console.log(schedule.testMode
      ? 'Тестовый режим. Проверка каждые 2 минуты.'
      : schedule.time + ' (' + schedule.timeZone + '), окно ' + schedule.duration + ' мин.');

    if (eco && !schedule.currentWindow()) {
      console.log('Окно завершилось во время запуска Chromium или загрузки магазина.');
      return;
    }
    const controls = promoControls(page);
    let lastWindow = null;
    let lastSlot = null;
    // The shared browser lock, cold start and navigation can cross a minute.
    // Carry only a real pending slot into the first iteration, never across windows.
    const requestedWindow = schedule.currentWindow(requestedAt);
    let pendingSlot = requestedWindow ? schedule.checkSlot(requestedAt) : null;

    while (!page.isClosed()) {
      const now = new Date();
      const windowDate = schedule.currentWindow(now);
      if (lastWindow && !windowDate && lastAttempt !== lastWindow) {
        console.log(lastWindow + ': окно завершилось без отправки WIPE.');
      }
      const scheduled = windowDate ? schedule.checkSlot(now) : null;
      const slot = scheduled ?? (windowDate === requestedWindow ? pendingSlot : null);
      pendingSlot = null;
      if (slot === null) refreshedWindow = null;
      if (windowDate !== lastWindow) lastSlot = null;
      lastWindow = windowDate;
      if (!windowDate || windowDate === lastAttempt) {
        if (eco) return;
        if (needsRecovery && recoverableBrowserPage(page.url())) {
          needsRecovery = !await openPromoPage(page);
        }
        await delay(idleDelay());
        continue;
      }

      if (slot !== null && slot !== lastSlot) {
        if (scheduled === null) {
          console.log(windowDate + ': отложенная проверка после ожидания Chromium или загрузки магазина.');
        }
        lastSlot = slot;
        const check = await refreshPromoPage(page, controls.inspect, {
          windowDate, lastAttempt, refreshedWindow, needsRecovery,
        });
        needsRecovery = check.needsRecovery;
        // A previous response may have been a temporary error or a stale offer.
        // On the next slot reload the store, leaving login and verification alone.
        refreshedWindow = null;
        if (check.pageProblem) {
          console.log('Проверка: ' + check.pageProblem);
        } else {
          lastAttempt = await checkPromo(page, controls, { windowDate, lastAttempt, schedule });
          if (eco && lastAttempt === windowDate) return;
        }
      }
      // Release the shared browser lock between checks so H1Reward can run too.
      if (eco) return;
      await delay(idleDelay());
    }
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Ошибка AutoReward:', error.name, error.code || '', 'Проверьте журнал и выполните install.sh --check.');
    process.exitCode = 1;
  });
}

module.exports = { promoControls, checkPromo, waitForPromo, browserOptions, idleDelay, runBrowser, runManualBrowser, manualSessionAlive, loadLastAttempt, claimPromo, refreshPromoPage, createPageCheck };
