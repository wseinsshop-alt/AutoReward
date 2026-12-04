const assert = require('node:assert/strict');
const test = require('node:test');
const { errors } = require('playwright');
const { claimPromo } = require('../index.cjs');

const previous = '2026-12-02';
const today = '2026-12-03';

function prepareClaim(click) {
  const writes = [];
  return {
    writes,
    options: {
      button: { click },
      windowDate: today,
      lastAttempt: previous,
      stillEligible: async () => true,
      recordAttempt: async (date) => { writes.push(date); },
    },
  };
}

function timeout(...lines) {
  return new errors.TimeoutError('Timeout 5000ms exceeded.\nCall log:\n' + lines.join('\n'));
}

test('a button covered after the trial still gets another scheduled attempt', async () => {
  const { writes, options } = prepareClaim(async () => {
    assert.deepEqual(writes, [today]);
    throw timeout('\x1b[2m  - waiting for getByRole(\'button\')\x1b[22m', '    - overlay intercepts pointer events');
  });

  assert.equal(await claimPromo(options), previous);
  assert.deepEqual(writes, [today, previous]);

  options.button.click = async () => { assert.deepEqual(writes, [today, previous, today]); };
  assert.equal(await claimPromo(options), today);
  assert.deepEqual(writes, [today, previous, today]);
});

test('a timeout after mouse input keeps the recorded attempt', async () => {
  const { writes, options } = prepareClaim(async () => {
    throw timeout('  - waiting for getByRole(\'button\')', '    - performing click action', '    - waiting for scheduled navigations to finish');
  });
  assert.equal(await claimPromo(options), today);
  assert.deepEqual(writes, [today]);
});

test('an unclassified click failure keeps the recorded attempt', async () => {
  const { writes, options } = prepareClaim(async () => { throw new Error('browser disconnected'); });
  assert.equal(await claimPromo(options), today);
  assert.deepEqual(writes, [today]);
});

test('a closed window or newly requested verification releases an unused attempt', async () => {
  const { writes, options } = prepareClaim(async () => { assert.fail('Unexpected click'); });
  options.stillEligible = async () => false;
  assert.equal(await claimPromo(options), previous);
  assert.deepEqual(writes, [today, previous]);
});

test('a failed browser inspection releases the recorded attempt before restarting', async () => {
  const { writes, options } = prepareClaim(async () => { assert.fail('Unexpected click'); });
  options.stillEligible = async () => { throw new Error('browser disconnected'); };

  await assert.rejects(claimPromo(options), /browser disconnected/);
  assert.deepEqual(writes, [today, previous]);
});

test('the already activated status is logged after the click and keeps the daily attempt', async (t) => {
  const messages = [];
  const { writes, options } = prepareClaim(async () => { messages.push('click'); });
  t.mock.method(console, 'log', (message) => { messages.push(message); });
  options.readAlreadyActivated = async () => true;

  assert.equal(await claimPromo(options), today);
  assert.deepEqual(writes, [today]);
  assert.deepEqual(messages, [
    'click',
    today + ': кнопка нажата.',
    today + ': магазин показывает «Сегодня код уже активирован».',
  ]);
});

test('waiting for the store notice can time out without undoing a confirmed click', async (t) => {
  const messages = [];
  const { writes, options } = prepareClaim(async () => {});
  t.mock.method(console, 'log', (message) => { messages.push(message); });
  options.readAlreadyActivated = async () => { throw new errors.TimeoutError('No notice appeared'); };

  assert.equal(await claimPromo(options), today);
  assert.deepEqual(writes, [today]);
  assert.deepEqual(messages, [today + ': кнопка нажата.', today + ': проверь начисление по балансу.']);
});
