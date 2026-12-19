const test = require('node:test');
const assert = require('node:assert/strict');
const { createSchedule } = require('../schedule.cjs');

test('the default window uses Moscow time and ends before 05:10', () => {
  const schedule = createSchedule({});
  assert.equal(schedule.time, '05:00');
  const slots = Array.from({ length: 12 }, (_, i) =>
    schedule.checkSlot(new Date(Date.UTC(2026, 11, 1, 2, i, 38))));
  assert.deepEqual(slots, [0, null, 2, null, 4, null, 6, null, 8, null, null, null]);
  assert.equal(schedule.currentWindow(new Date('2026-12-01T01:59:59Z')), null);
  assert.equal(schedule.currentWindow(new Date('2026-12-01T02:00:00Z')), '2026-12-01');
  assert.equal(schedule.currentWindow(new Date('2026-12-01T02:09:59Z')), '2026-12-01');
  assert.equal(schedule.currentWindow(new Date('2026-12-01T02:10:00Z')), null);
});

test('a window spanning midnight is recorded under its start date', () => {
  const schedule = createSchedule({
    PROMO_TIME_ZONE: 'UTC',
    PROMO_HOUR: '23',
    PROMO_MINUTE: '58',
    PROMO_WINDOW_MINUTES: '5',
  });
  assert.equal(schedule.currentWindow(new Date('2026-12-31T23:58Z')), '2026-12-31');
  assert.equal(schedule.currentWindow(new Date('2027-01-01T00:02Z')), '2026-12-31');
  assert.equal(schedule.currentWindow(new Date('2027-01-01T00:03Z')), null);
});

test('both occurrences of a repeated hour use the same attempt date', () => {
  const schedule = createSchedule({
    PROMO_TIME_ZONE: 'America/New_York',
    PROMO_HOUR: '01',
    PROMO_MINUTE: '30',
  });
  assert.equal(schedule.currentWindow(new Date('2026-11-01T05:32Z')), '2026-11-01');
  assert.equal(schedule.currentWindow(new Date('2026-11-01T06:32Z')), '2026-11-01');
});

test('a skipped local hour does not trigger outside the window', () => {
  const schedule = createSchedule({
    PROMO_TIME_ZONE: 'America/New_York',
    PROMO_HOUR: '02',
    PROMO_MINUTE: '20',
  });
  assert.equal(schedule.currentWindow(new Date('2026-03-08T06:59Z')), null);
  assert.equal(schedule.currentWindow(new Date('2026-03-08T07:00Z')), null);
});

test('invalid settings are rejected', () => {
  assert.throws(() => createSchedule({ PROMO_MINUTE: '60' }), /PROMO_MINUTE/);
  assert.throws(() => createSchedule({ PROMO_WINDOW_MINUTES: '0' }), /PROMO_WINDOW_MINUTES/);
  assert.throws(() => createSchedule({ PROMO_TIME_ZONE: 'Moscow time' }), RangeError);
});

test('the check interval is configurable in whole minutes', () => {
  assert.equal(createSchedule({}).interval, 2);
  assert.equal(createSchedule({ PROMO_INTERVAL_MINUTES: '7' }).interval, 7);
  assert.throws(() => createSchedule({ PROMO_INTERVAL_MINUTES: '0' }), /PROMO_INTERVAL_MINUTES/);
});

test('test mode checks every two minutes outside the configured window', () => {
  const env = { PROMO_INTERVAL_MINUTES: '7' };
  const afterWindow = new Date('2026-12-01T10:00:00Z');
  const testSchedule = createSchedule({ ...env, PROMO_TEST_MODE: '1' });

  assert.equal(testSchedule.interval, 2);
  assert.equal(testSchedule.currentWindow(afterWindow), '2026-12-01');

  const normalSchedule = createSchedule(env);
  assert.equal(normalSchedule.interval, 7);
  assert.equal(normalSchedule.currentWindow(afterWindow), null);
});

test('idle polling wakes at the next minute boundary even across midnight', () => {
  const { idleDelay } = require('../index.cjs');
  assert.equal(idleDelay(new Date('2026-12-31T23:59:59.950Z')), 50);
  assert.equal(idleDelay(new Date('2027-01-01T00:00:00Z')), 60000);
});
