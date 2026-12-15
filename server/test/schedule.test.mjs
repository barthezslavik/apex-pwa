import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeBusy, nextFree, planReminders, busyWithFailures, callQueue } from '../src/schedule.mjs';

const H = 3600e3, M = 60e3;
import { tzMidnight } from '../src/service.mjs';
test('tzMidnight: day starts at local midnight in the business time zone', () => {
  const t = Date.parse('2026-12-16T03:30:00Z'); // 21:30 on Dec 15 in Chicago
  assert.equal(new Date(tzMidnight(t, 'America/Chicago')).toISOString(), '2026-12-15T06:00:00.000Z');
  assert.equal(new Date(tzMidnight(t, 'UTC')).toISOString(), '2026-12-16T00:00:00.000Z');
});

test('mergeBusy merges overlaps', () => {
  assert.deepEqual(mergeBusy([{ start: 3, end: 5 }, { start: 1, end: 4 }, { start: 7, end: 8 }]), [{ start: 1, end: 5 }, { start: 7, end: 8 }]);
});
test('nextFree skips chained busy blocks', () => {
  assert.equal(nextFree([{ start: 10, end: 20 }, { start: 20, end: 30 }], 15), 30);
  assert.equal(nextFree([{ start: 10, end: 20 }], 5), 5);
});
test('reminder inside a busy block moves to its end', () => {
  const busy = [{ start: 12 * H, end: 13 * H }];
  const { reminders } = planReminders([{ id: 'a', at: 12 * H + 30 * M }], busy, { now: 0 });
  assert.equal(reminders[0].fireAt, 13 * H);
  assert.equal(reminders[0].moved, true);
});
test('time promised to a client is not moved: it becomes a conflict with a suggestion', () => {
  const busy = [{ start: 12 * H, end: 13 * H }];
  const { reminders, conflicts } = planReminders([{ id: 'm', at: 12 * H + 30 * M, promisedToClient: true }], busy, { now: 0 });
  assert.equal(reminders.length, 0);
  assert.equal(conflicts[0].suggest, 13 * H + 15 * M);
});
test('failed calendar makes the whole window busy', () => {
  const b = busyWithFailures({ busy: [], failed: ['primary'], from: 0, to: 24 * H });
  assert.deepEqual([b[0].start, b[0].end], [0, 24 * H]);
});
test('call queue: promised today, then new leads, then signals', () => {
  const q = callQueue({ signals: [{ c: 's' }], newLeads: [{ c: 'n' }], promisedToday: [{ c: 'p', at: 5 }] });
  assert.deepEqual(q.map(x => x.c), ['p', 'n', 's']);
});
