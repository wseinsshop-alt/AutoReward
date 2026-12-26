const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createSchedule } = require('../schedule.cjs');
const { withFollowUp, nextMinute } = require('../followup.cjs');

const date = '2026-12-26';
const at = value => new Date(date + 'T' + value + ':00+03:00');
const notice = time => 'Следующая активация с 26.12.2026, ' + time + ' МСК';
function file(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'follow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'next.json');
}

test('accepts only a valid Moscow eligibility minute', () => {
  assert.equal(nextMinute(notice('05:08')), at('05:09').getTime());
  for (const invalid of ['other', notice('05:67'), notice('25:00'), notice('05:08').replace('26.12','31.02')]) {
    assert.equal(nextMinute(invalid), null);
  }
});
test('a late reset survives a restart and expires; new settings supersede it', t => {
  const path = file(t);
  withFollowUp(createSchedule({}), path).defer(notice('09:32'), date, at('05:00'));
  const plan = withFollowUp(createSchedule({}), path);
  assert.equal(plan.currentWindow(at('09:32')), null);
  assert.equal(plan.currentWindow(at('09:33')), date);
  assert.ok(plan.checkSlot(at('09:33')) !== null);
  assert.equal(plan.checkSlot(at('09:34')), null);
  assert.equal(plan.currentWindow(at('09:43')), null);
  assert.equal(withFollowUp(createSchedule({PROMO_HOUR:'07'}), path).currentWindow(at('09:33')), null);
});
test('05:08:59 cooldown is covered without scheduling another day', t => {
  const path = file(t);
  const plan = withFollowUp(createSchedule({}), path);
  for (const text of [notice('05:07'), notice('04:58'), notice('05:08').replace('26.12','27.12')]) {
    plan.defer(text, date, at('05:00'));
    assert.equal(fs.existsSync(path), false);
  }
  plan.defer(notice('05:08'), date, at('05:00'));
  assert.ok(plan.checkSlot(at('05:09')) !== null);
  assert.equal(plan.currentWindow(at('05:19')), null);
});
test('the next normal window cannot inherit yesterday’s extra slots', t => {
  const plan = withFollowUp(createSchedule({}), file(t));
  plan.defer('Следующая активация с 27.12.2026, 04:58 МСК', date, at('05:00'));
  assert.equal(plan.currentWindow(new Date('2026-12-27T04:59:00+03:00')), date);
  const next = new Date('2026-12-27T05:01:00+03:00');
  assert.equal(plan.currentWindow(next), '2026-12-27');
  assert.equal(plan.checkSlot(next), null);
});
