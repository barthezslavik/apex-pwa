import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busyFromSlots } from '../src/gcal.mjs';

const at = (hm) => { const [h, m] = hm.split(':').map(Number); const d = new Date(2026, 11, 18, h, m); return d.getTime(); };
test('a gap between free slots is busy; CRM appointments inside it are not', () => {
  const slots = ['13:15', '13:30', '13:45', '14:00', '14:15', '14:30', '14:45', '16:15', '16:30'].map(at);
  assert.deepEqual(busyFromSlots(slots).map(b => [b.start, b.end]), [[at('15:00'), at('16:15')]]);
  const withMeet = busyFromSlots(slots, [{ start: at('15:00'), end: at('15:30') }]);
  assert.deepEqual(withMeet.map(b => [b.start, b.end]), [[at('15:30'), at('16:15')]]);
});
test('no gaps across days, nothing from one slot', () => {
  assert.deepEqual(busyFromSlots([at('16:30'), at('16:30') + 864e5]), []);
  assert.deepEqual(busyFromSlots([at('10:00')]), []);
});
