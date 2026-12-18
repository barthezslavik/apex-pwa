import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDue, zoned } from '../src/due.mjs';

const tz = 'America/Chicago';
const now = zoned(2026, 11, 18, 9, 30, tz); // Friday Dec 18, 09:30 Chicago
const at = (d, h, mi = 0) => zoned(2026, 11, d, h, mi, tz);
test('task dues from speech land on the next such moment', () => {
  assert.equal(resolveDue('by Thursday', { now, tz }), at(24, 17));
  assert.equal(resolveDue('Friday at 10am', { now, tz }), at(25, 10));
  assert.equal(resolveDue('today 10:00', { now, tz }), at(18, 10));
  assert.equal(resolveDue('today', { now, tz }), at(18, 17));
  assert.equal(resolveDue('tomorrow 3pm', { now, tz }), at(19, 15));
  assert.equal(resolveDue('Wed, 15:00', { now, tz }), at(23, 15));
  assert.equal(resolveDue('by Jan 15', { now, tz }), zoned(2027, 0, 15, 17, 0, tz));
  assert.equal(resolveDue('2026-12-20T10:00:00Z', { now, tz }), Date.parse('2026-12-20T10:00:00Z'));
  assert.equal(resolveDue('when he is ready', { now, tz }), null);
});
test('message times look back', () => {
  assert.equal(resolveDue('15:41', { now, tz, past: true }), at(17, 15, 41));
  assert.equal(resolveDue('09:12', { now, tz, past: true }), at(18, 9, 12));
  assert.equal(resolveDue('Tue 17:02', { now, tz, past: true }), at(15, 17, 2));
  assert.equal(resolveDue('Nov 9', { now, tz, past: true, defaultHour: 12 }), zoned(2026, 10, 9, 12, 0, tz));
});
