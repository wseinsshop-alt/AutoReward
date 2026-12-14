const { test } = require('node:test');
const assert = require('node:assert/strict');
const { browserOptions } = require('../index.cjs');

test('eco uses full Chromium without a display and preserves graphical login', () => {
  const eco = browserOptions(true, 'Europe/Moscow');
  assert.equal(eco.channel, 'chromium');
  assert.equal(eco.headless, true);
  assert.equal(browserOptions(false, 'Europe/Moscow').headless, false);
});
